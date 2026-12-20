import type { Localized, Packet, Row } from '../types.ts';
import { buildPacket, findField, layerFields, ipToInt, sameSubnet } from '../packet.ts';
import type { Sim } from '../sim.ts';
import { makeEthFrame } from './helpers.ts';
import { dispatchFrame } from './dispatch.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

export function arpRowId(nodeId: string, ip: string): string {
  return `arp:${nodeId}:${ip}`;
}

type ArpCallback = (mac: string, ifaceId: string) => void;
const pending = new WeakMap<Sim, Map<string, Array<ArpCallback>>>();

function pendingMap(sim: Sim) {
  let m = pending.get(sim);
  if (!m) { m = new Map(); pending.set(sim, m); }
  return m;
}

export function getArpEntry(sim: Sim, nodeId: string, ip: string): Row | undefined {
  return sim.state.nodes[nodeId]?.tables.arp?.rows.find((r) => r.cells.ip === ip);
}

export function learnArp(sim: Sim, nodeId: string, ip: string, mac: string, iface: string, type = 'dynamic'): Row {
  const table = sim.table(nodeId, 'arp');
  const id = arpRowId(nodeId, ip);
  const existing = table.rows.find((r) => r.id === id);
  const row: Row = {
    id,
    cells: { ip, mac: mac.toLowerCase(), iface, type, age: String(Math.round(sim.now / 1000)) },
    meta: { source: L('ARP 报文学习', 'Learned from ARP'), rfc: 'RFC 826' },
  };
  if (existing) sim.updateTableRow(nodeId, 'arp', row, L('收到 ARP 报文，刷新缓存', 'ARP received; refresh cache'), 'RFC 826');
  else sim.emitTable(nodeId, 'arp', row, L('收到 ARP 报文，写入缓存', 'ARP received; insert cache entry'), 'RFC 826');
  return row;
}

function removeArp(sim: Sim, nodeId: string, ip: string, reason: Localized) {
  sim.emit('table.remove', {
    node: nodeId, table: { kind: 'arp', rowId: arpRowId(nodeId, ip) },
    data: { rowId: arpRowId(nodeId, ip), remove: [arpRowId(nodeId, ip)], reason, rfc: 'RFC 826' },
  });
  const t = sim.table(nodeId, 'arp');
  const i = t.rows.findIndex((r) => r.id === arpRowId(nodeId, ip));
  if (i >= 0) t.rows.splice(i, 1);
}

export function arpAge(sim: Sim, nodeId: string, ageSeconds?: number): void {
  const ageSec = ageSeconds ?? Number(sim.param('arp.ageSeconds', 300));
  const table = sim.table(nodeId, 'arp');
  const expired = table.rows.filter((r) => r.cells.type === 'dynamic' && sim.now - (r.meta?.updatedAt ?? 0) >= ageSec * 1000).map((r) => r.id);
  if (expired.length) {
    sim.emit('table.age', { node: nodeId, table: { kind: 'arp' }, data: { tableKind: 'arp', remove: expired, reason: L('ARP 缓存老化', 'ARP cache aging') } });
    const t = sim.table(nodeId, 'arp');
    for (const id of expired) {
      const i = t.rows.findIndex((r) => r.id === id);
      if (i >= 0) t.rows.splice(i, 1);
    }
  } else {
    sim.emit('table.age', { node: nodeId, table: { kind: 'arp' }, data: { tableKind: 'arp', scanned: table.rows.length, ageSeconds: ageSec } });
  }
}

function buildArpPacket(sim: Sim, mode: 'request' | 'reply', sha: string, spa: string, tha: string, tpa: string, dstMac: string): Packet {
  const id = sim.packetId(mode === 'request' ? 'arp-req' : 'arp-rep');
  return makeEthFrame(sim, {
    id,
    dstMac,
    srcMac: sha,
    etherType: 0x0806,
    inner: [{
      defKey: 'arp',
      values: {
        'arp.htype': 1, 'arp.ptype': 0x0800, 'arp.hlen': 6, 'arp.plen': 4,
        'arp.oper': mode === 'request' ? 1 : 2,
        'arp.sha': sha, 'arp.spa': spa, 'arp.tha': tha, 'arp.tpa': tpa,
      },
    }],
  });
}

export function sendArpRequest(
  sim: Sim,
  nodeId: string,
  ifaceId: string,
  spa: string,
  tpa: string,
  opts: { gratuitous?: boolean } = {},
): Packet {
  const sha = sim.macOf(nodeId, ifaceId);
  const packet = buildArpPacket(sim, 'request', sha, spa, opts.gratuitous ? sha : '00:00:00:00:00:00', tpa, 'ff:ff:ff:ff:ff:ff');
  sim.emit('app.send', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: opts.gratuitous ? 'arp.gratuitous' : 'arp.request', target: tpa } });
  sim.transmit({
    packet, fromNode: nodeId, iface: ifaceId,
    onArrive: (s, node, iface) => dispatchFrame(s, node, iface, packet),
  });
  return packet;
}

export function sendArpReply(sim: Sim, nodeId: string, ifaceId: string, srcMac: string, senderIp: string, targetMac: string, targetIp: string): Packet {
  const packet = buildArpPacket(sim, 'reply', srcMac, senderIp, targetMac, targetIp, targetMac);
  sim.emit('app.send', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'arp.reply', target: targetIp } });
  sim.transmit({
    packet, fromNode: nodeId, iface: ifaceId,
    onArrive: (s, node, iface) => dispatchFrame(s, node, iface, packet),
  });
  return packet;
}

/** Resolve L3 target IP to MAC, routing through gateway if needed. */
export function resolveArp(sim: Sim, nodeId: string, targetIp: string, cb: ArpCallback): void {
  const node = sim.node(nodeId);
  let nextHopIp = targetIp;
  let outIface = node.ifaces.find((i) => i.ip && i.mask && sameSubnet(i.ip, targetIp, i.mask));
  if (!outIface) {
    // check if target IP is one of router's own interfaces
    const own = node.ifaces.find((i) => i.ip === targetIp);
    if (own) { cb(sim.macOf(nodeId, own.id), own.id); return; }
    const route = sim.routeLookup(nodeId, targetIp);
    if (!route) {
      sim.emit('net.drop', { node: nodeId, data: { reason: 'no-route', dest: targetIp } });
      return;
    }
    nextHopIp = route.nextHop;
    const ifaceId = sim.resolveNextHopInterface(nodeId, nextHopIp, route.iface) ?? route.iface;
    outIface = sim.iface(nodeId, ifaceId);
  }
  if (!outIface || !outIface.ip) {
    sim.emit('net.drop', { node: nodeId, data: { reason: 'no-route', dest: targetIp } });
    return;
  }
  const ifaceId = outIface.id;
  const entry = getArpEntry(sim, nodeId, nextHopIp);
  if (entry && entry.cells.mac) {
    const res = outIface.ip ? sameSubnet(outIface.ip, targetIp, outIface.mask ?? '255.255.255.255') : false;
    void res;
    cb(entry.cells.mac, ifaceId);
    return;
  }
  const key = `${nodeId}|${nextHopIp}`;
  const map = pendingMap(sim);
  const list = map.get(key) ?? [];
  list.push(cb);
  map.set(key, list);
  // send request (single request; retry timer scheduled)
  sendArpRequest(sim, nodeId, ifaceId, outIface.ip, nextHopIp);
  const retryMs = Number(sim.param('arp.retryMs', 0));
  if (retryMs > 0) {
    const maxRetries = Number(sim.param('arp.retries', 0));
    const attempt = (n: number) => {
      sim.timer(nodeId, 'ARP Retry', retryMs, () => {
        const still = map.get(key);
        if (!still || still.length === 0) return;
        if (getArpEntry(sim, nodeId, nextHopIp)) return;
        if (n < maxRetries) {
          sendArpRequest(sim, nodeId, ifaceId, outIface!.ip!, nextHopIp);
          attempt(n + 1);
        } else {
          sim.emit('net.drop', { node: nodeId, data: { reason: 'arp-timeout', target: nextHopIp } });
          map.delete(key);
        }
      });
    };
    attempt(1);
  }
}

export function dispatchArpFrame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const fields = layerFields(packet.layers[1]);
  const oper = Number(fields['arp.oper']);
  const sha = String(fields['arp.sha']).toLowerCase();
  const spa = String(fields['arp.spa']);
  const tha = String(fields['arp.tha']).toLowerCase();
  const tpa = String(fields['arp.tpa']);
  const node = sim.node(nodeId);
  // RFC 826: merge sender mapping into cache before looking at opcode
  learnArp(sim, nodeId, spa, sha, ifaceId);
  if (oper === 1) {
    const isLocal = node.ifaces.some((i) => i.ip === tpa);
    const proxy = !isLocal && node.kind === 'router' && sim.param('arp.proxy', false);
    if (isLocal || proxy) {
      const replyIface = node.ifaces.find((i) => i.ip === (isLocal ? tpa : node.ifaces.find((x) => x.id === ifaceId)?.ip)) ?? sim.iface(nodeId, ifaceId);
      const replyMac = sim.macOf(nodeId, replyIface?.id ?? ifaceId);
      if (proxy) {
        sim.emit('proto.decision', {
          node: nodeId,
          data: {
            kind: 'arp.proxy',
            winner: sha,
            note: L(`代理 ARP：目标 ${tpa} 不在本接口，但路由表可达，使用路由器 ${replyMac} 应答`, `Proxy ARP: ${tpa} not local but routable; respond with router MAC ${replyMac}`),
            rfc: 'RFC 1027',
          },
        });
      }
      sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'arp.request', target: tpa } });
      sendArpReply(sim, nodeId, replyIface?.id ?? ifaceId, replyMac, tpa, sha, spa);
      // Note: for proxy reply, SPA should be the target IP being resolved (tpa), which we already pass.
    } else {
      if ('arp.proxy' in sim.params) {
        sim.emit('proto.decision', {
          node: nodeId,
          iface: ifaceId,
          packet: packet.id,
          data: {
            kind: 'arp.proxy',
            proxied: false,
            target: tpa,
            note: L(`代理 ARP 未启用：R1 不是 ${tpa} 本身且不代答，丢弃该请求`, `Proxy ARP disabled: R1 is not ${tpa} and does not answer for it; drop the request`),
            rfc: 'RFC 1027',
          },
        });
      }
      sim.emit('net.drop', { node: nodeId, iface: ifaceId, packet: packet.id, data: { packetId: packet.id, reason: 'arp-not-target', target: tpa } });
    }
    return;
  }
  if (oper === 2) {
    const targetNode = sim.nodeByIp(tpa);
    const local = node.ifaces.some((i) => i.ip === tpa);
    if (local || (tha === '' || tha === sim.macOf(nodeId, ifaceId)) || targetNode?.id === nodeId) {
      sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'arp.reply', sender: spa } });
    }
    const key = `${nodeId}|${spa}`;
    const map = pendingMap(sim);
    const cbs = map.get(key);
    if (cbs) {
      map.delete(key);
      for (const cb of cbs) cb(sha, ifaceId);
    }
  }
}

export function arpGratuitous(sim: Sim, nodeId: string, ip?: string, ifaceId?: string): void {
  const node = sim.node(nodeId);
  const iface = sim.iface(nodeId, ifaceId) ?? node.ifaces[0];
  const addr = ip ?? iface?.ip;
  if (!iface || !addr) return;
  const sha = sim.macOf(nodeId, iface.id);
  const packet = buildArpPacket(sim, 'request', sha, addr, sha, addr, 'ff:ff:ff:ff:ff:ff');
  // For gratuitous ARP, THA = SHA and TPA = SPA (ARP Announcement, RFC 5227)
  sim.emit('app.send', { node: nodeId, iface: iface.id, packet: packet.id, data: { action: 'arp.gratuitous' } });
  sim.transmit({
    packet, fromNode: nodeId, iface: iface.id,
    onArrive: (s, n, i) => {
      dispatchFrame(s, n, i, packet);
      const f = layerFields(packet.layers[1]);
      if (n !== nodeId && s.node(n).kind !== 'switch') {
        learnArp(s, n, String(f['arp.spa']), String(f['arp.sha']), i);
        sim.emit('app.recv', { node: n, iface: i, packet: packet.id, data: { action: 'arp.gratuitous', sender: String(f['arp.spa']) } });
      }
    },
  });
  void node;
}

export function arpCacheHitDemo(sim: Sim, nodeId: string, targetIp: string): void {
  const entry = getArpEntry(sim, nodeId, targetIp);
  sim.emit('proto.decision', {
    node: nodeId,
    data: {
      kind: 'arp.cache-lookup',
      found: !!entry,
      target: targetIp,
      mac: entry?.cells.mac,
      note: entry
        ? L(`ARP 缓存命中 ${targetIp} → ${entry.cells.mac}，无需广播`, `ARP cache hit ${targetIp} → ${entry.cells.mac}; no broadcast needed`)
        : L(`ARP 缓存未命中 ${targetIp}，需要发送 ARP 请求`, `ARP cache miss for ${targetIp}; must send ARP request`),
      rfc: 'RFC 826',
    },
  });
}
