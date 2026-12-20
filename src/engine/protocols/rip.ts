import type { Localized, Packet, Row } from '../types.ts';
import { makeEthFrame, layerFields } from './helpers.ts';
import { serializeFields, checksum16, ipToInt, intToIp, maskToPrefix, findLayer, setField, layerHeaderBytes, recomputeEthernetFcs } from '../packet.ts';
import { normalizePrefix } from '../tables.ts';
import type { Sim } from '../sim.ts';
import { dispatchFrame } from './dispatch.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

export interface RipEntryInput {
  ip: string;
  mask?: string;
  nextHop?: string;
  metric: number;
  routeTag?: number;
  afi?: number;
}

const RIP_PORT = 520;
const RIPv2_MCAST_IP = '224.0.0.9';
const RIPv2_MCAST_MAC = '01:00:5e:00:00:09';

function classfulMask(ip: string): string {
  const first = Number(ip.split('.')[0] ?? 0);
  if (first < 128) return '255.0.0.0';
  if (first < 192) return '255.255.0.0';
  if (first < 224) return '255.255.255.0';
  return '255.255.255.255';
}

function entriesSpecs(version: number, entries: RipEntryInput[]) {
  return entries.map((e) => {
    if (version === 1) {
      return {
        defKey: 'ripv1.entry',
        values: {
          'ripv1.entry.afi': e.afi ?? 2,
          'ripv1.entry.zero1': 0,
          'ripv1.entry.ip': e.ip,
          'ripv1.entry.zero2': 0,
          'ripv1.entry.zero3': 0,
          'ripv1.entry.metric': e.metric,
        },
      };
    }
    return {
      defKey: 'rip.entry',
      values: {
        'rip.entry.afi': e.afi ?? 2,
        'rip.entry.routeTag': e.routeTag ?? 0,
        'rip.entry.ip': e.ip,
        'rip.entry.subnetMask': e.mask ?? '255.255.255.0',
        'rip.entry.nextHop': e.nextHop ?? '0.0.0.0',
        'rip.entry.metric': e.metric,
      },
    };
  });
}

export function buildRipPacket(sim: Sim, srcIp: string, dstIp: string, srcMac: string, dstMac: string, version: number, command: number, entries: RipEntryInput[]): Packet {
  const n = entries.length;
  const ripLen = 4 + 20 * n;
  const udpLen = 8 + ripLen;
  const ipLen = 20 + udpLen;
  const inner: any[] = [
    {
      defKey: 'ipv4',
      values: {
        'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.dscp': 0, 'ipv4.ecn': 0,
        'ipv4.totalLen': ipLen, 'ipv4.id': 1 + (sim.now & 0xff), 'ipv4.flags': 0, 'ipv4.fragOffset': 0,
        'ipv4.ttl': 64, 'ipv4.proto': 17, 'ipv4.src': srcIp, 'ipv4.dst': dstIp,
      },
    },
    {
      defKey: 'udp',
      values: { 'udp.srcPort': RIP_PORT, 'udp.dstPort': RIP_PORT, 'udp.length': udpLen, 'udp.checksum': 0 },
    },
    {
      defKey: 'rip',
      values: { 'rip.command': command, 'rip.version': version, 'rip.reserved': 0 },
    },
    ...entriesSpecs(version, entries),
  ];
  const packet = makeEthFrame(sim, { dstMac, srcMac, etherType: 0x0800, inner });
  // compute UDP checksum over pseudo-header + UDP + RIP message + entries
  const udp = findLayer(packet, 'udp', 0)!;
  const udpBytes = serializeFields('udp', { ...layerFields(udp), 'udp.checksum': 0 });
  const tail: number[] = [];
  for (const layer of packet.layers) {
    if (layer.proto !== 'rip') continue;
    tail.push(...layerHeaderBytes(layer));
  }
  const src = ipToInt(srcIp), dst = ipToInt(dstIp);
  const pseudo = [(src >>> 24) & 255, (src >>> 16) & 255, (src >>> 8) & 255, src & 255, (dst >>> 24) & 255, (dst >>> 16) & 255, (dst >>> 8) & 255, dst & 255, 0, 17, ((udpBytes.length + tail.length) >> 8) & 255, (udpBytes.length + tail.length) & 255];
  let csum = checksum16([...pseudo, ...udpBytes, ...tail]);
  if (csum === 0) csum = 0xffff;
  setField(udp, 'udp.checksum', csum);
  recomputeEthernetFcs(packet);
  return packet;
}

const RIP_ADMIN_DISTANCE = 120; // common vendor default; RFC 1058/2453 does not mandate an AD value

function sendRipFrom(sim: Sim, fromNode: string, version: number, command: number, entries: RipEntryInput[], opts: { to?: string; iface?: string; poisonReverse?: boolean } = {}) {
  const iface = sim.iface(fromNode, opts.iface) ?? sim.node(fromNode).ifaces.find((i) => i.ip);
  if (!iface?.ip) return;
  const dstIp = version === 2 ? RIPv2_MCAST_IP : '255.255.255.255';
  const dstMac = version === 2 ? RIPv2_MCAST_MAC : 'ff:ff:ff:ff:ff:ff';
  const links = sim.linksOf(fromNode).filter((l) => l.up && (!opts.to || sim.peerOf(l, fromNode).node === opts.to));
  for (const link of links) {
    const side = link.a.node === fromNode ? link.a : link.b;
    const outIface = sim.iface(fromNode, side.iface);
    if (!outIface?.ip) continue;
    let sendEntries = entries;
    if (command === 2) {
      // Split horizon: do not advertise a RIP route back out the interface it was learned from.
      // With poison reverse, advertise it with metric 16 instead.
      sendEntries = [];
      for (const e of entries) {
        if ((e.afi ?? 2) === 0xffff) { sendEntries.push(e); continue; }
        const mask = version === 1 ? classfulMask(e.ip) : (e.mask && e.mask !== '0.0.0.0' ? e.mask : classfulMask(e.ip));
        const prefix = normalizePrefix(`${e.ip}/${maskToPrefix(mask)}`);
        const row = sim.state.nodes[fromNode]?.tables.route?.rows.find((r) => r.id === `route:${fromNode}:${prefix}`);
        const learnedHere = !!row && !!row.cells.source?.startsWith('RIP') && row.cells.iface === outIface.id;
        if (learnedHere) {
          if (opts.poisonReverse) sendEntries.push({ ...e, metric: 16 });
          continue;
        }
        sendEntries.push(e);
      }
    }
    const packet = buildRipPacket(sim, outIface.ip, dstIp, sim.macOf(fromNode, outIface.id), dstMac, version, command, sendEntries);
    sim.emit('app.send', { node: fromNode, iface: outIface.id, packet: packet.id, data: { action: version === 1 ? 'ripv1.send' : 'ripv2.send', command, version } });
    sim.transmit({ packet, fromNode, iface: outIface.id, linkId: link.id, onArrive: (s, n, i) => dispatchFrame(s, n, i, packet) });
  }
}

function installRipRoute(sim: Sim, nodeId: string, ifaceId: string, srcIp: string, version: number, e: RipEntryInput): void {
  if ((e.afi ?? 2) === 0xffff) return; // authentication entry (RIPv2)
  const ip = e.ip;
  const mask = version === 1 ? classfulMask(ip) : (e.mask && e.mask !== '0.0.0.0' ? e.mask : classfulMask(ip));
  const prefix = normalizePrefix(`${ip}/${maskToPrefix(mask)}`);
  const nextHop = e.nextHop && e.nextHop !== '0.0.0.0' ? e.nextHop : srcIp;
  const metric = Math.min(16, e.metric + 1);
  const table = sim.table(nodeId, 'route');
  const id = `route:${nodeId}:${prefix}`;
  if (e.metric >= 16 || metric >= 16) {
    const existing = table.rows.find((r) => r.id === id && r.cells.source?.startsWith('RIP'));
    if (existing) {
      sim.removeTableRow(nodeId, 'route', existing.id, L(`RIP 撤销/毒化反转：${prefix} metric=16（infinity）`, `RIP withdraw/poison reverse: ${prefix} metric=16 (infinity)`), version === 1 ? 'RFC 1058 §3.4.2' : 'RFC 2453 §3.9.2');
    }
    sim.emit('proto.decision', {
      node: nodeId,
      data: {
        kind: 'rip.update', version, prefix, srcIp, receivedMetric: e.metric, installedMetric: 16, action: 'withdraw',
        note: L(`RIP v${version} 收到 ${prefix} metric=16（不可达），不安装并撤销旧路由`, `RIP v${version} received ${prefix} metric=16 (infinity); withdraw old route`),
        rfc: version === 1 ? 'RFC 1058 §3.4.2' : 'RFC 2453 §3.9.2',
      },
    });
    return;
  }
  const existing = table.rows.find((r) => r.id === id);
  const outIfaceId = sim.iface(nodeId, ifaceId)?.id ?? ifaceId;
  if (existing) {
    const existingIsRip = !!existing.cells.source?.startsWith('RIP');
    if (!existingIsRip) {
      // RIP administrative distance (common vendor default 120) is worse than connected/static/OSPF.
      sim.emit('proto.decision', {
        node: nodeId,
        data: {
          kind: 'rip.update', version, prefix, nextHop, srcIp, iface: outIfaceId, receivedMetric: e.metric, installedMetric: Number(existing.cells.metric ?? 0), action: 'ignored',
          note: L(`RIP v${version} 收到 ${prefix} 但已有更优来源 ${existing.cells.source}（管理距离 ${RIP_ADMIN_DISTANCE} 更差），不覆盖`, `RIP v${version} received ${prefix} but existing source ${existing.cells.source} is preferred (RIP administrative distance ${RIP_ADMIN_DISTANCE} is worse); do not overwrite`),
          rfc: version === 1 ? 'RFC 1058 §3.4.2' : 'RFC 2453 §3.9.2',
        },
      });
      return;
    }
    const existingMetric = Number(existing.cells.metric ?? 16);
    const sameNextHop = existing.cells.nextHop === nextHop;
    if (!sameNextHop && metric >= existingMetric) {
      sim.emit('proto.decision', {
        node: nodeId,
        data: {
          kind: 'rip.update', version, prefix, nextHop, srcIp, iface: outIfaceId, receivedMetric: e.metric, installedMetric: existingMetric, action: 'ignored',
          note: L(`RIP v${version} 收到 ${prefix} metric=${metric}（来自不同下一跳），不比现有 metric=${existingMetric} 更优，保留原路由`, `RIP v${version} received ${prefix} metric=${metric} from a different next hop; not better than existing metric=${existingMetric}, keep old route`),
          rfc: version === 1 ? 'RFC 1058 §3.4.2' : 'RFC 2453 §3.9.2',
        },
      });
      return;
    }
  }
  const row: Row = {
    id,
    cells: { prefix, nextHop, iface: outIfaceId, metric: String(metric), source: `RIP v${version}` },
    meta: { source: L(`RIP v${version}（来自 ${srcIp}）`, `RIP v${version} (from ${srcIp})`), rfc: version === 1 ? 'RFC 1058 §3.4.2' : 'RFC 2453 §3.9.2' },
  };
  if (existing) sim.updateTableRow(nodeId, 'route', row, L(`RIP v${version} 更新路由 ${prefix} metric=${metric}`, `RIP v${version} update ${prefix} metric=${metric}`), version === 1 ? 'RFC 1058 §3.4.2' : 'RFC 2453 §3.9.2');
  else sim.emitTable(nodeId, 'route', row, L(`RIP v${version} 安装路由 ${prefix} metric=${metric}`, `RIP v${version} install ${prefix} metric=${metric}`), version === 1 ? 'RFC 1058 §3.4.2' : 'RFC 2453 §3.9.2');
  sim.emit('proto.decision', {
    node: nodeId,
    data: {
      kind: 'rip.update', version, prefix, nextHop, srcIp, iface: sim.iface(nodeId, ifaceId)?.id, receivedMetric: e.metric, installedMetric: metric,
      note: L(`RIP v${version} 收到 ${prefix} metric=${e.metric} → 加 1 跳后安装 metric=${metric}，下一跳 ${nextHop}`, `RIP v${version} received ${prefix} metric=${e.metric} → installed metric=${metric} (+1 hop), next hop ${nextHop}`),
      rfc: version === 1 ? 'RFC 1058 §3.4.2' : 'RFC 2453 §3.9.2',
    },
  });
}

export function handleRipFrame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const rip = packet.layers.find((l) => l.proto === 'rip' && (l.defKey === 'rip' || l.fields.some((f) => f.id === 'rip.command')));
  if (!rip) return;
  const hf = layerFields(rip);
  const command = Number(hf['rip.command']);
  const version = Number(hf['rip.version']);
  const ip = findLayer(packet, 'ipv4', 0);
  const srcIp = ip ? String(layerFields(ip)['ipv4.src']) : '';
  const entryLayers = packet.layers.filter((l) => l.defKey === 'ripv1.entry' || l.defKey === 'rip.entry');
  const entries: RipEntryInput[] = entryLayers.map((layer) => {
    const f = layerFields(layer);
    if (layer.defKey === 'ripv1.entry') {
      return { ip: String(f['ripv1.entry.ip']), metric: Number(f['ripv1.entry.metric']), afi: Number(f['ripv1.entry.afi']) };
    }
    return {
      ip: String(f['rip.entry.ip']),
      mask: String(f['rip.entry.subnetMask']),
      nextHop: String(f['rip.entry.nextHop']),
      metric: Number(f['rip.entry.metric']),
      routeTag: Number(f['rip.entry.routeTag']),
      afi: Number(f['rip.entry.afi']),
    };
  });
  sim.emit('app.recv', {
    node: nodeId, iface: ifaceId, packet: packet.id,
    data: { action: 'rip.recv', command, version, from: srcIp, entries: entries.length },
  });
  if (command === 1) {
    // Request: respond with full routing table/connected prefixes (version matches request)
    const table = sim.table(nodeId, 'route');
    const response: RipEntryInput[] = [];
    for (const ifc of sim.node(nodeId).ifaces) {
      if (ifc.ip && ifc.mask) {
        const net = intToIp((ipToInt(ifc.ip) & ipToInt(ifc.mask)) >>> 0);
        response.push({ ip: net, mask: ifc.mask, metric: 1, routeTag: 0, nextHop: '0.0.0.0' });
      } else if (ifc.ip) {
        response.push({ ip: ifc.ip, mask: classfulMask(ifc.ip), metric: 1 });
      }
    }
    for (const r of table.rows) {
      if (r.cells.source?.startsWith('RIP')) {
        const [net] = r.cells.prefix.split('/');
        const metric = Number(r.cells.metric);
        if (net !== srcIp) response.push({ ip: net, mask: classfulMask(net), metric: metric >= 16 ? 16 : metric, routeTag: 0 });
      }
    }
    if (!response.some((e) => e.ip === srcIp)) {
      response.push({ ip: srcIp, mask: classfulMask(srcIp), metric: 1 });
    }
    sim.at(10, () => sendRipFrom(sim, nodeId, version, 2, response, { iface: sim.iface(nodeId, ifaceId)?.id }));
    return;
  }
  if (command === 2) {
    for (const e of entries) installRipRoute(sim, nodeId, ifaceId, srcIp, version, e);
  }
}

function emitRipTimers(sim: Sim, nodeId: string) {
  const updateMs = Number(sim.param('rip.updateSeconds', 30)) * 1000;
  const timeoutMs = Number(sim.param('rip.timeoutSeconds', 180)) * 1000;
  const gcMs = Number(sim.param('rip.gcSeconds', 120)) * 1000;
  sim.emit('proto.timer', { node: nodeId, data: { timer: 'RIP Update', phase: 'start', durationMs: updateMs } });
  sim.emit('proto.timer', { node: nodeId, data: { timer: 'RIP Timeout', phase: 'start', durationMs: timeoutMs } });
  sim.emit('proto.timer', { node: nodeId, data: { timer: 'RIP Garbage Collection', phase: 'start', durationMs: gcMs } });
}

export const ripActions = {
  'rip.v1-send'(sim: Sim, args: any) {
    const from = String(args.from);
    const entries: RipEntryInput[] = args.entries ?? [];
    if (args.emitTimers !== false) emitRipTimers(sim, from);
    sendRipFrom(sim, from, 1, Number(args.command ?? 2), entries, { to: args.to ? String(args.to) : undefined });
  },
  'rip.v1-request'(sim: Sim, args: any) {
    const from = String(args.from);
    emitRipTimers(sim, from);
    sendRipFrom(sim, from, 1, 1, [{ ip: '0.0.0.0', metric: 16 }], { to: args.to ? String(args.to) : undefined });
  },
  'rip.v2-send'(sim: Sim, args: any) {
    const from = String(args.from);
    const entries: RipEntryInput[] = args.entries ?? [];
    if (args.emitTimers !== false) emitRipTimers(sim, from);
    if (args.poisonReverse) {
      sim.emit('proto.decision', {
        node: from,
        data: {
          kind: 'rip.poison-reverse', version: 2, entries,
          note: L('RIP v2 水平分割+毒化反转：向学来该路由的接口回告 metric=16（infinity）', 'RIPv2 split horizon with poison reverse: advertise metric=16 (infinity) back toward the interface the route was learned from'),
          rfc: 'RFC 2453 §3.4.3 / §3.8',
        },
      });
    }
    sendRipFrom(sim, from, 2, Number(args.command ?? 2), entries, { to: args.to ? String(args.to) : undefined, iface: args.iface ? String(args.iface) : undefined, poisonReverse: !!args.poisonReverse });
  },
};
