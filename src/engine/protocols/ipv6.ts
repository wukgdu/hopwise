import type { Localized, Packet, Row } from '../types.ts';
import {
  buildPacket, clonePacket, findLayer, layerFields, setField, checksum16, serializeFields,
  parseIPv6, formatIPv6, macToBytes, recomputeEthernetFcs,
} from '../packet.ts';
import { packetDefs } from '../defs.ts';
import type { Sim } from '../sim.ts';
import { makeEthFrame, linkLocalIpv6 } from './helpers.ts';
import { dispatchFrame } from './dispatch.ts';
import { handleOspfv3Frame } from './ospfv3.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

function ndRowId(nodeId: string, ip: string): string { return `ipv6.neighbor:${nodeId}:${ip}`; }

function getNd(sim: Sim, nodeId: string, ip: string): Row | undefined {
  return sim.state.nodes[nodeId]?.tables['ipv6.neighbor']?.rows.find((r) => r.cells.ipv6 === ip);
}

function learnNd(sim: Sim, nodeId: string, ip: string, mac: string, iface: string): void {
  const row: Row = {
    id: ndRowId(nodeId, ip),
    cells: { ipv6: ip, mac: mac.toLowerCase(), iface, state: 'REACHABLE' },
    meta: { source: L('邻居发现学习', 'Learned via Neighbor Discovery'), rfc: 'RFC 4861 §5.1' },
  };
  const exists = sim.table(nodeId, 'ipv6.neighbor').rows.some((r) => r.id === row.id);
  if (exists) sim.updateTableRow(nodeId, 'ipv6.neighbor', row, L('刷新邻居缓存', 'Refresh neighbor cache'), 'RFC 4861 §5.1');
  else sim.emitTable(nodeId, 'ipv6.neighbor', row, L('写入邻居缓存', 'Insert neighbor cache entry'), 'RFC 4861 §5.1');
}

type Cb = (mac: string, iface: string) => void;
const pending = new WeakMap<Sim, Map<string, Cb[]>>();

function pendingMap(sim: Sim) {
  let m = pending.get(sim);
  if (!m) { m = new Map(); pending.set(sim, m); }
  return m;
}

function solicitedNodeMulticast(targetIp: string): { ip: string; mac: string } {
  const v = parseIPv6(targetIp);
  const low = Number(v & 0xffffffn);
  const b1 = (low >> 16) & 0xff, b2 = (low >> 8) & 0xff, b3 = low & 0xff;
  const prefix = 0xff0200000000000000000001ff000000n;
  const ip = formatIPv6(prefix | BigInt(low));
  const mac = `33:33:ff:${b1.toString(16).padStart(2, '0')}:${b2.toString(16).padStart(2, '0')}:${b3.toString(16).padStart(2, '0')}`;
  return { ip, mac };
}

export function ipv6Ifaces(node: { ifaces: Array<{ id: string; ip?: string }> }): Array<{ id: string; ip: string }> {
  return node.ifaces.filter((i) => i.ip && i.ip.includes(':')).map((i) => ({ id: i.id, ip: i.ip! }));
}

function prefixOfLength(ip: string): number {
  const p = ip.split('/');
  return p.length > 1 ? Number(p[1]) : 64;
}

function findSourceIface(sim: Sim, nodeId: string, dstIp: string): { id: string; ip: string } | undefined {
  const node = sim.node(nodeId);
  const own = ipv6Ifaces(node);
  if (own.length === 0) return undefined;
  // if destination is on-link to a directly connected node, choose that interface
  for (const link of sim.linksOf(nodeId)) {
    const peer = sim.peerOf(link, nodeId);
    const peerNode = sim.state.nodes[peer.node];
    if (peerNode && ipv6Ifaces(peerNode).some((i) => i.ip === dstIp)) {
      const side = link.a.node === nodeId ? link.a : link.b;
      const i = own.find((x) => x.id === side.iface);
      if (i) return i;
    }
  }
  const prefix = dstIp.split(':').slice(0, 4).join(':');
  const match = own.find((i) => i.ip.split(':').slice(0, 4).join(':') === prefix);
  return match ?? own[0];
}

export function sendIpv6L3(sim: Sim, opts: {
  fromNode: string; dstIp: string; proto: number;
  inner: Array<{ defKey: string; values?: Record<string, number | string>; payloadBytes?: number[] }>;
  payloadBytes?: number[]; hopLimit?: number; srcIface?: string; srcIp?: string;
  origin?: string; target?: string; multicastDstMac?: string;
}): void {
  const srcIface = opts.srcIface ? sim.iface(opts.fromNode, opts.srcIface) : findSourceIface(sim, opts.fromNode, opts.dstIp);
  const srcIp = opts.srcIp ?? (srcIface?.ip?.includes(':') ? srcIface!.ip! : undefined);
  if (!srcIface || !srcIp) {
    sim.emit('net.drop', { node: opts.fromNode, data: { reason: 'no-ipv6-source', dest: opts.dstIp } });
    return;
  }
  const sendWithMac = (dstMac: string, ifaceId: string) => {
    const hopLimit = opts.hopLimit ?? Number(sim.param('ipv6.hopLimit', 64));
    let payloadBits = (opts.payloadBytes?.length ?? 0) * 8;
    for (const s of opts.inner) payloadBits += packetDefs[s.defKey].headerBits + (s.payloadBytes?.length ?? 0) * 8;
    const packet = makeEthFrame(sim, {
      dstMac,
      srcMac: sim.macOf(opts.fromNode, ifaceId),
      etherType: 0x86dd,
      inner: [
        {
          defKey: 'ipv6',
          values: {
            'ipv6.version': 6, 'ipv6.trafficClass': 0, 'ipv6.flowLabel': 0,
            'ipv6.payloadLen': payloadBits / 8,
            'ipv6.nextHeader': opts.proto,
            'ipv6.hopLimit': hopLimit,
            'ipv6.src': srcIp,
            'ipv6.dst': opts.dstIp,
          },
        },
        ...opts.inner.map((s) => ({ ...s })),
      ],
    });
    // ICMPv6 checksum with IPv6 pseudo-header
    const icmp = findLayer(packet, 'icmpv6', 0);
    if (icmp) {
      const f = layerFields(icmp);
      f['icmpv6.checksum'] = 0;
      const icmpBytes = serializeFields('icmpv6', f);
      const icmpSpec = opts.inner.find((x) => x.defKey === 'icmpv6');
      const payload = icmpSpec?.payloadBytes ?? [];
      const upperLen = icmpBytes.length + payload.length;
      const pseudo = [
        ...bigintToBytes(parseIPv6(srcIp), 16),
        ...bigintToBytes(parseIPv6(opts.dstIp), 16),
        (upperLen >>> 24) & 255, (upperLen >>> 16) & 255, (upperLen >>> 8) & 255, upperLen & 255,
        0, 0, 0, opts.proto,
      ];
      setField(icmp, 'icmpv6.checksum', checksum16([...pseudo, ...icmpBytes, ...payload]));
      recomputeEthernetFcs(packet);
    }
    sim.emit('app.send', { node: opts.fromNode, iface: ifaceId, packet: packet.id, data: { action: 'ipv6.send', dst: opts.dstIp, proto: opts.proto } });
    sim.transmit({
      packet, fromNode: opts.fromNode, iface: ifaceId, origin: opts.origin ?? opts.fromNode, target: opts.target,
      onArrive: (s, n, i) => dispatchFrame(s, n, i, packet),
    });
  };
  if (opts.multicastDstMac) {
    sendWithMac(opts.multicastDstMac, srcIface.id);
    return;
  }
  if (opts.dstIp.startsWith('ff')) {
    const m = solicitedNodeMulticast(opts.dstIp);
    sendWithMac(m.mac, srcIface.id);
    return;
  }
  const route = ipv6Route(sim, opts.fromNode, opts.dstIp);
  const ndTarget = route?.nextHopIp ?? opts.dstIp;
  resolveNd(sim, opts.fromNode, ndTarget, (dstMac, ifaceId) => sendWithMac(dstMac, ifaceId));
}

function bigintToBytes(v: bigint, len: number): number[] {
  const out: number[] = [];
  for (let i = len - 1; i >= 0; i--) out.push(Number((v >> BigInt(i * 8)) & 0xffn));
  return out;
}

export function resolveNd(sim: Sim, nodeId: string, targetIp: string, cb: Cb): void {
  const entry = getNd(sim, nodeId, targetIp);
  if (entry) {
    const iface = sim.iface(nodeId, entry.cells.iface)?.id ?? sim.node(nodeId).ifaces[0]?.id ?? '';
    cb(entry.cells.mac, iface);
    return;
  }
  const src = findSourceIface(sim, nodeId, targetIp);
  if (!src) { sim.emit('net.drop', { node: nodeId, data: { reason: 'no-ipv6-source' } }); return; }
  const key = `${nodeId}|${targetIp}`;
  const map = pendingMap(sim);
  const list = map.get(key) ?? [];
  list.push(cb);
  map.set(key, list);
  const mno = solicitedNodeMulticast(targetIp);
  const targetBytes = bigintToBytes(parseIPv6(targetIp), 16);
  sim.emit('proto.decision', {
    node: nodeId,
    data: { kind: 'nd.resolve', target: targetIp, note: L(`邻居缓存未命中，发送 NS 查询 ${targetIp}`, `Neighbor cache miss; send NS for ${targetIp}`), rfc: 'RFC 4861 §4.3' },
  });
  sendIpv6L3(sim, {
    fromNode: nodeId,
    dstIp: mno.ip,
    proto: 58,
    multicastDstMac: mno.mac,
    srcIface: src.id,
    inner: [{
      defKey: 'icmpv6',
      values: { 'icmpv6.type': 135, 'icmpv6.code': 0, 'icmpv6.ndTarget': targetIp },
      payloadBytes: targetBytes,
    }],
    origin: nodeId,
    target: targetIp,
  });
}

/** Naive on-link/route lookup for IPv6 demonstration topologies. */
export function ipv6Route(sim: Sim, nodeId: string, dstIp: string): { nextHopNode: string; outIface: string; nextHopIp: string } | undefined {
  const node = sim.node(nodeId);
  for (const link of sim.linksOf(nodeId)) {
    if (!link.up) continue;
    const side = link.a.node === nodeId ? link.a : link.b;
    const peer = sim.peerOf(link, nodeId);
    const peerNode = sim.state.nodes[peer.node];
    const target = ipv6Ifaces(peerNode).find((i) => i.ip === dstIp);
    if (target) {
      return { nextHopNode: peer.node, outIface: sim.iface(nodeId, side.iface)?.id ?? side.iface, nextHopIp: target.ip };
    }
  }
  // try a router neighbor that can reach dst (one more hop)
  for (const link of sim.linksOf(nodeId)) {
    if (!link.up) continue;
    const side = link.a.node === nodeId ? link.a : link.b;
    const peer = sim.peerOf(link, nodeId);
    const peerNode = sim.state.nodes[peer.node];
    if (peerNode?.kind === 'router') {
      const peerIf = ipv6Ifaces(peerNode)[0];
      if (peerIf) return { nextHopNode: peer.node, outIface: sim.iface(nodeId, side.iface)?.id ?? side.iface, nextHopIp: peerIf.ip };
    }
  }
  void node;
  return undefined;
}

export function handleIpv6Frame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const ipv6 = findLayer(packet, 'ipv6', 0);
  if (!ipv6) return;
  const f = layerFields(ipv6);
  const dst = String(f['ipv6.dst']);
  const src = String(f['ipv6.src']);
  const nextHeader = Number(f['ipv6.nextHeader']);
  const node = sim.node(nodeId);
  const local = node.ifaces.some((i) => i.ip === dst || (i.ip?.includes(':') && i.ip.split('/')[0] === dst) || linkLocalIpv6(sim, nodeId, i) === dst);
  const multicast = dst.startsWith('ff');
  let ndType = 0;
  if (nextHeader === 58) {
    const icmpLayer = findLayer(packet, 'icmpv6', 0);
    if (icmpLayer) ndType = Number(layerFields(icmpLayer)['icmpv6.type']);
  }
  const linkLocalNd = nextHeader === 58 && [129, 132, 133, 134, 135, 136].includes(ndType);
  const ospfv3Mcast = dst === 'ff02::5' || dst === 'ff02::6';
  if (nextHeader === 89 && (local || ospfv3Mcast)) {
    handleOspfv3Frame(sim, nodeId, ifaceId, packet);
    return;
  }
  if (local || (multicast && nextHeader === 58) || linkLocalNd) {
    if (nextHeader === 58) deliverIcmpv6(sim, nodeId, ifaceId, packet);
    else sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { proto: nextHeader } });
    return;
  }
  if (node.kind !== 'router') {
    sim.emit('net.drop', { node: nodeId, iface: ifaceId, packet: packet.id, data: { packetId: packet.id, reason: 'not-router' } });
    return;
  }
  const hopLimit = Number(f['ipv6.hopLimit']);
  if (hopLimit <= 1) {
    sim.emit('net.drop', { node: nodeId, iface: ifaceId, packet: packet.id, data: { packetId: packet.id, reason: 'hop-limit-expired', src, dst } });
    // ICMPv6 Time Exceeded type 3 code 0 (RFC 4443 §3.3)
    sendIpv6L3(sim, {
      fromNode: nodeId, dstIp: src, proto: 58,
      inner: [{ defKey: 'icmpv6', values: { 'icmpv6.type': 3, 'icmpv6.code': 0 } }],
      origin: nodeId,
    });
    return;
  }
  const route = ipv6Route(sim, nodeId, dst);
  if (!route) {
    sim.emit('net.drop', { node: nodeId, iface: ifaceId, packet: packet.id, data: { packetId: packet.id, reason: 'no-route', dst } });
    return;
  }
  sim.emit('proto.decision', {
    node: nodeId, iface: ifaceId, packet: packet.id,
    data: {
      kind: 'ipv6.forward', destination: dst, nextHop: route.nextHopIp, outIface: route.outIface,
      hopLimitBefore: hopLimit, hopLimitAfter: hopLimit - 1,
      note: L(`IPv6 逐跳转发：Hop Limit ${hopLimit} → ${hopLimit - 1}（IPv6 无首部校验和）`, `IPv6 hop-by-hop forwarding: Hop Limit ${hopLimit} → ${hopLimit - 1} (no header checksum)`),
      rfc: 'RFC 8200 §3',
    },
  });
  const fwd = clonePacket(packet, packet.id);
  const fip = findLayer(fwd, 'ipv6', 0)!;
  setField(fip, 'ipv6.hopLimit', hopLimit - 1);
  resolveNd(sim, nodeId, route.nextHopIp, (dstMac) => {
    const eth = fwd.layers[0];
    setField(eth, 'eth.dst', dstMac);
    setField(eth, 'eth.src', sim.macOf(nodeId, route.outIface));
    recomputeEthernetFcs(fwd);
    sim.transmit({
      packet: fwd, fromNode: nodeId, iface: route.outIface,
      onArrive: (s, n, i) => dispatchFrame(s, n, i, fwd),
    });
  });
}

function deliverIcmpv6(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const icmp = findLayer(packet, 'icmpv6', 0);
  const ip = findLayer(packet, 'ipv6', 0);
  if (!icmp || !ip) return;
  const f = layerFields(icmp);
  const ipf = layerFields(ip);
  const type = Number(f['icmpv6.type']);
  const srcIp = String(ipf['ipv6.src']);
  const dstIp = String(ipf['ipv6.dst']);
  const eth = packet.layers[0];
  const srcMac = String(layerFields(eth)['eth.src']);
  const node = sim.node(nodeId);
  if (type === 135) {
    // Neighbor Solicitation
    const target = String(f['icmpv6.ndTarget'] ?? '');
    learnNd(sim, nodeId, srcIp, srcMac, ifaceId);
    sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'nd.ns', target, src: srcIp } });
    if (target && node.ifaces.some((i) => i.ip === target)) {
      // send Neighbor Advertisement unicast back to source
      const flags = node.kind === 'router' ? 0x80000000 : 0;
      sendIpv6L3(sim, {
        fromNode: nodeId, dstIp: srcIp, proto: 58,
        inner: [{ defKey: 'icmpv6', values: { 'icmpv6.type': 136, 'icmpv6.code': 0, 'icmpv6.ndTarget': target, 'icmpv6.ndFlags': node.kind === 'router' ? '0xE0000000' : '0x60000000' } }],
        origin: nodeId, target: srcIp, srcIp: target,
      });
      void flags;
    }
    return;
  }
  if (type === 136) {
    const target = String(f['icmpv6.ndTarget'] ?? srcIp);
    learnNd(sim, nodeId, srcIp, srcMac, ifaceId);
    sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'nd.na', target, mac: srcMac } });
    const key = `${nodeId}|${srcIp}`;
    const map = pendingMap(sim);
    const cbs = map.get(key);
    if (cbs) {
      map.delete(key);
      for (const cb of cbs) cb(srcMac, ifaceId);
    }
    return;
  }
  if (type === 133) {
    // Router Solicitation
    sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'nd.rs', from: srcIp } });
    if (node.kind === 'router') {
      learnNd(sim, nodeId, srcIp, srcMac, ifaceId);
      const prefix = String(sim.param('ipv6.prefix', '2001:db8:1::/64'));
      sendIpv6L3(sim, {
        fromNode: nodeId, dstIp: srcIp, proto: 58,
        inner: [{ defKey: 'icmpv6', values: { 'icmpv6.type': 134, 'icmpv6.code': 0, 'icmpv6.prefix': prefix } }],
        origin: nodeId, target: srcIp,
      });
    }
    return;
  }
  if (type === 134) {
    // Router Advertisement -> SLAAC
    sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'nd.ra', from: srcIp, prefix: f['icmpv6.prefix'] } });
    if (!node.ifaces.some((i) => i.ip && i.ip.includes(':') && i.ip !== '::')) {
      const prefix = String(f['icmpv6.prefix'] ?? sim.param('ipv6.prefix', '2001:db8:1::/64')).split('/')[0];
      const mac = macToBytes(sim.macOf(nodeId, ifaceId));
      mac[0] ^= 0x02; // flip universal/local bit
      const iidBytes = [...mac.slice(0, 3), 0xff, 0xfe, ...mac.slice(3)];
      let iid = 0n;
      for (const b of iidBytes) iid = (iid << 8n) | BigInt(b);
      const addr = formatIPv6(parseIPv6(prefix) | iid);
      sim.emit('explain.marker', {
        node: nodeId,
        data: {
          text: L(`SLAAC：根据前缀 ${prefix}/64 与 EUI-64 接口标识生成地址 ${addr}/64`, `SLAAC: form ${addr}/64 from prefix ${prefix}/64 and EUI-64 interface identifier`),
        },
      });
      sim.emit('explain.marker', { node: nodeId, data: { nodeId, ifaceUpdate: { ifaceId, patch: { ip: addr } } } });
    }
    return;
  }
  if (type === 128) {
    sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'ping6.echo-request', from: srcIp } });
    sendIpv6L3(sim, {
      fromNode: nodeId, dstIp: srcIp, proto: 58,
      inner: [{ defKey: 'icmpv6', values: { 'icmpv6.type': 129, 'icmpv6.code': 0 } }],
      origin: nodeId, target: srcIp,
    });
    return;
  }
  if (type === 129) {
    sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'ping6.echo-reply', from: srcIp } });
    return;
  }
  if (type === 3) {
    sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'icmpv6.time-exceeded', from: srcIp } });
    return;
  }
  sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'icmpv6.other', type } });
}

function echoIpv6(sim: Sim, from: string, toIp: string, hopLimit?: number): void {
  sendIpv6L3(sim, {
    fromNode: from, dstIp: toIp, proto: 58, hopLimit,
    inner: [{ defKey: 'icmpv6', values: { 'icmpv6.type': 128, 'icmpv6.code': 0 } }],
    origin: from, target: toIp,
  });
}

export const ipv6Actions = {
  'ipv6.nd'(sim: Sim, args: any) {
    const from = String(args.from);
    const toIp = String(args.to);
    resolveNd(sim, from, toIp, (mac) => {
      sim.emit('proto.decision', {
        node: from,
        data: { kind: 'nd.resolved', target: toIp, mac, note: L(`ND 解析完成：${toIp} → ${mac}`, `ND resolution complete: ${toIp} → ${mac}`), rfc: 'RFC 4861 §4.4' },
      });
    });
  },
  'ipv6.slaac'(sim: Sim, args: any) {
    const host = String(args.host);
    const router = String(args.router ?? args.to);
    const hostIface = sim.iface(host);
    const routerIface = sim.iface(router);
    if (!hostIface || !routerIface) return;
    const hostLinkLocal = String(args.hostLinkLocal ?? 'fe80::1');
    const routerLinkLocal = String(args.routerLinkLocal ?? 'fe80::2');
    // Router Solicitation to All-Routers multicast ff02::2
    sendIpv6L3(sim, {
      fromNode: host, dstIp: 'ff02::2', proto: 58,
      srcIface: hostIface.id, srcIp: hostLinkLocal,
      multicastDstMac: '33:33:00:00:00:02',
      inner: [{ defKey: 'icmpv6', values: { 'icmpv6.type': 133, 'icmpv6.code': 0 } }],
      origin: host, target: router,
    });
    void routerLinkLocal;
  },
  'ipv6.forward'(sim: Sim, args: any) {
    const from = String(args.from);
    const toIp = String(args.to);
    echoIpv6(sim, from, toIp, args.hopLimit !== undefined ? Number(args.hopLimit) : undefined);
  },
  'ipv6.ping'(sim: Sim, args: any) {
    echoIpv6(sim, String(args.from), String(args.to));
  },
};
