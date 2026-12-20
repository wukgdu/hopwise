import type { Localized, Packet, Row } from '../types.ts';
import {
  buildPacket, findLayer, layerFields, serializeFields, checksum16, ipToInt,
  setField,
} from '../packet.ts';
import { packetDefs } from '../defs.ts';
import type { Sim } from '../sim.ts';
import { makeEthFrame, payloadBytesForText } from './helpers.ts';
import { resolveArp } from './arp.ts';
import { dispatchFrame } from './dispatch.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

/** RFC 7348 §5 encapsulation overhead: outer Ethernet 14 + outer IPv4 20 + UDP 8 + VXLAN 8 = 50 bytes. */
export const VXLAN_OVERHEAD = 14 + 20 + 8 + 8;

export function vtepRowId(nodeId: string, mac: string, vni: number): string {
  return `vxlan.vtep:${nodeId}:${mac.toLowerCase()}:${vni}`;
}

function learnRemoteMac(sim: Sim, nodeId: string, mac: string, vtepIp: string, vni: number, iface: string, reason: Localized) {
  const id = vtepRowId(nodeId, mac, vni);
  const row: Row = {
    id,
    cells: { mac: mac.toLowerCase(), vtep: vtepIp, vni: String(vni), iface },
    meta: { source: L('VXLAN 数据平面学习', 'VXLAN data-plane learning'), rfc: 'RFC 7348 §4.1' },
  };
  const table = sim.table(nodeId, 'vxlan.vtep');
  if (table.rows.some((r) => r.id === id)) sim.updateTableRow(nodeId, 'vxlan.vtep', row, reason, 'RFC 7348 §4.1');
  else sim.emitTable(nodeId, 'vxlan.vtep', row, reason, 'RFC 7348 §4.1');
}

function learnLocalMac(sim: Sim, nodeId: string, mac: string, vni: number, port = 'local') {
  const id = `mac:${nodeId}:${mac.toLowerCase()}:${vni}`;
  const row: Row = {
    id,
    cells: { mac: mac.toLowerCase(), port, vlan: String(vni), type: 'static', age: String(Math.round(sim.now / 1000)) },
    meta: { source: L('VTEP 本地 MAC 表', 'VTEP local MAC table'), rfc: 'RFC 7348 §4.1' },
  };
  const table = sim.table(nodeId, 'mac');
  if (table.rows.some((r) => r.id === id)) sim.updateTableRow(nodeId, 'mac', row, L('刷新本地 MAC 表', 'Refresh local MAC table'), 'RFC 7348 §4.1');
  else sim.emitTable(nodeId, 'mac', row, L('写入本地 MAC 表', 'Insert local MAC entry'), 'RFC 7348 §4.1');
}

function buildVxlanPacket(sim: Sim, opts: {
  fromVtep: string; toVtepIp: string; vni: number;
  innerSrcMac: string; innerDstMac: string;
  innerSrcIp: string; innerDstIp: string;
  srcVtepIp: string;
  dstMac: string; srcMac: string;
  payloadBytes: number[];
  innerKind?: 'icmp' | 'arp' | 'udp';
  flood?: boolean;
}): Packet {
  const payload = opts.payloadBytes;
  const innerKind = opts.innerKind ?? 'icmp';
  let innerSpecs: any[];
  if (innerKind === 'arp') {
    innerSpecs = [
      { defKey: 'ethernet', values: { 'eth.dst': opts.innerDstMac, 'eth.src': opts.innerSrcMac, 'eth.type': 0x0806 } },
      { defKey: 'arp', values: { 'arp.htype': 1, 'arp.ptype': 0x0800, 'arp.hlen': 6, 'arp.plen': 4, 'arp.oper': 1, 'arp.sha': opts.innerSrcMac, 'arp.spa': opts.innerSrcIp, 'arp.tha': '00:00:00:00:00:00', 'arp.tpa': opts.innerDstIp } },
    ];
  } else if (innerKind === 'udp') {
    innerSpecs = [
      { defKey: 'ethernet', values: { 'eth.dst': opts.innerDstMac, 'eth.src': opts.innerSrcMac, 'eth.type': 0x0800 } },
      { defKey: 'ipv4', values: { 'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.totalLen': 20 + 8 + payload.length, 'ipv4.id': 1, 'ipv4.flags': 0, 'ipv4.fragOffset': 0, 'ipv4.ttl': 64, 'ipv4.proto': 17, 'ipv4.src': opts.innerSrcIp, 'ipv4.dst': opts.innerDstIp } },
      { defKey: 'udp', values: { 'udp.srcPort': 50000, 'udp.dstPort': 50000, 'udp.length': 8 + payload.length }, payloadBytes: payload },
    ];
  } else {
    innerSpecs = [
      { defKey: 'ethernet', values: { 'eth.dst': opts.innerDstMac, 'eth.src': opts.innerSrcMac, 'eth.type': 0x0800 } },
      { defKey: 'ipv4', values: { 'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.totalLen': 20 + 8 + payload.length, 'ipv4.id': 1, 'ipv4.flags': 0, 'ipv4.fragOffset': 0, 'ipv4.ttl': 64, 'ipv4.proto': 1, 'ipv4.src': opts.innerSrcIp, 'ipv4.dst': opts.innerDstIp } },
      { defKey: 'icmp', values: { 'icmp.type': 8, 'icmp.code': 0, 'icmp.rest': 0x12340001 }, payloadBytes: payload },
    ];
  }
  let innerBits = 0;
  for (const s of innerSpecs) innerBits += packetDefs[s.defKey].headerBits + (s.payloadBytes?.length ?? 0) * 8;
  const innerBytes = innerBits / 8;
  const outerPayload = 8 + 8 + innerBytes; // UDP header + VXLAN header + inner frame
  const udpSrc = 49152 + (hashString(`${opts.innerSrcMac}|${opts.innerDstMac}`) % (65535 - 49152));
  const specs = [
    { defKey: 'ethernet', values: { 'eth.dst': opts.dstMac, 'eth.src': opts.srcMac, 'eth.type': 0x0800 } },
    {
      defKey: 'ipv4',
      values: {
        'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.dscp': 0, 'ipv4.ecn': 0,
        'ipv4.totalLen': 20 + outerPayload,
        'ipv4.id': 0x1111, 'ipv4.flags': 0, 'ipv4.fragOffset': 0,
        'ipv4.ttl': 64, 'ipv4.proto': 17,
        'ipv4.src': opts.srcVtepIp, 'ipv4.dst': opts.toVtepIp,
      },
    },
    {
      defKey: 'udp',
      values: { 'udp.srcPort': udpSrc, 'udp.dstPort': 4789, 'udp.length': 8 + 8 + innerBytes, 'udp.checksum': 0 },
    },
    {
      defKey: 'vxlan',
      values: { 'vxlan.flags': 0x08, 'vxlan.reserved1': 0, 'vxlan.vni': opts.vni, 'vxlan.reserved2': 0 },
    },
    ...innerSpecs,
  ];
  const packet = buildPacket(sim.packetId('vxlan'), specs);
  // compute outer UDP checksum over pseudo-header + UDP + VXLAN + inner frame
  const udp = findLayer(packet, 'udp', 0)!;
  const udpFields = layerFields(udp);
  udpFields['udp.checksum'] = 0;
  const udpBytes = serializeFields('udp', udpFields);
  const tailStart = packet.layers.findIndex((l) => l.proto === 'vxlan');
  const tailBytes: number[] = [];
  for (let i = tailStart; i < packet.layers.length; i++) {
    const layer = packet.layers[i];
    tailBytes.push(...serializeFields(layer.defKey!, layerFields(layer)));
    if (layer.proto === 'icmp') tailBytes.push(...payload);
  }
  const src = ipToInt(opts.srcVtepIp), dst = ipToInt(opts.toVtepIp);
  const pseudo = [(src >>> 24) & 255, (src >>> 16) & 255, (src >>> 8) & 255, src & 255, (dst >>> 24) & 255, (dst >>> 16) & 255, (dst >>> 8) & 255, dst & 255, 0, 17, ((udpBytes.length + tailBytes.length) >> 8) & 255, (udpBytes.length + tailBytes.length) & 255];
  let sum = checksum16([...pseudo, ...udpBytes, ...tailBytes]);
  if (sum === 0) sum = 0xffff;
  setField(udp, 'udp.checksum', sum);
  return packet;
}

function hashString(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

function vtepIp(sim: Sim, nodeId: string): string {
  return sim.node(nodeId).ifaces.find((i) => i.ip)?.ip ?? '192.168.0.1';
}

function sendVxlanPacket(sim: Sim, opts: { fromVtep: string; toVtep: string; vni: number; innerSrcMac: string; innerDstMac: string; innerSrcIp: string; innerDstIp: string; payloadBytes: number[]; floods?: boolean; innerKind?: 'icmp' | 'arp' | 'udp' }): void {
  const from = opts.fromVtep;
  const toIp = vtepIp(sim, opts.toVtep);
  const srcIp = vtepIp(sim, from);
  const innerDstIp = opts.innerDstIp;
  resolveArp(sim, from, toIp, (dstMac, ifaceId) => {
    const packet = buildVxlanPacket(sim, {
      fromVtep: from, toVtepIp: toIp, vni: opts.vni,
      innerSrcMac: opts.innerSrcMac, innerDstMac: opts.innerDstMac,
      innerSrcIp: opts.innerSrcIp, innerDstIp,
      srcVtepIp: srcIp, dstMac, srcMac: sim.macOf(from, ifaceId),
      payloadBytes: opts.payloadBytes, innerKind: opts.innerKind, flood: opts.floods,
    });
    sim.emit('app.send', { node: from, iface: ifaceId, packet: packet.id, data: { action: 'vxlan.encapsulate', vni: opts.vni, dstVtep: toIp, innerDstMac: opts.innerDstMac, overhead: VXLAN_OVERHEAD } });
    sim.emit('proto.decision', {
      node: from,
      data: {
        kind: 'vxlan.encapsulate',
        vni: opts.vni,
        outerSrc: srcIp,
        outerDst: toIp,
        udpDst: 4789,
        overheadBytes: VXLAN_OVERHEAD,
        note: L(`VXLAN 封装：外层 Eth(14)+IPv4(20)+UDP(8, dst 4789)+VXLAN(8) = ${VXLAN_OVERHEAD} 字节开销，VNI=${opts.vni}`, `VXLAN encapsulation: outer Eth(14)+IPv4(20)+UDP(8, dst 4789)+VXLAN(8) = ${VXLAN_OVERHEAD} bytes overhead, VNI=${opts.vni}`),
        rfc: 'RFC 7348 §5',
      },
    });
    sim.transmit({
      packet, fromNode: from, iface: ifaceId,
      onArrive: (s, n, i) => dispatchFrame(s, n, i, packet),
    });
  });
}

function outerVni(packet: Packet): number {
  const v = findLayer(packet, 'vxlan', 0);
  return v ? Number(layerFields(v)['vxlan.vni']) : 0;
}

function innerEthernet(packet: Packet): Packet | null {
  const idx = packet.layers.findIndex((l) => l.proto === 'vxlan');
  if (idx < 0 || idx + 1 >= packet.layers.length) return null;
  const innerLayers = packet.layers.slice(idx + 1);
  return { id: `${packet.id}-inner`, layers: innerLayers };
}

export function handleVxlanFrame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const vxlan = findLayer(packet, 'vxlan', 0);
  const outerIp = findLayer(packet, 'ipv4', 0);
  if (!vxlan || !outerIp) return;
  if (sim.node(nodeId).kind !== 'vtep') {
    sim.emit('net.drop', { node: nodeId, iface: ifaceId, packet: packet.id, data: { packetId: packet.id, reason: 'not-vtep' } });
    return;
  }
  const vf = layerFields(vxlan);
  const vni = Number(vf['vxlan.vni']);
  const flags = Number(vf['vxlan.flags']);
  const srcVtepIp = String(layerFields(outerIp)['ipv4.src']);
  const inner = innerEthernet(packet);
  if (!inner) return;
  const innerEth = inner.layers[0];
  const ie = layerFields(innerEth);
  const innerSrcMac = String(ie['eth.src']);
  const innerDstMac = String(ie['eth.dst']);
  sim.emit('app.recv', {
    node: nodeId, iface: ifaceId, packet: packet.id,
    data: { action: 'vxlan.decapsulate', vni, flags, outerSrc: srcVtepIp, innerSrcMac, innerDstMac },
  });
  if ((flags & 0x08) === 0) {
    sim.emit('net.drop', { node: nodeId, packet: packet.id, data: { packetId: packet.id, reason: 'vxlan-i-flag-zero', vni } });
    return;
  }
  // learn inner source MAC -> remote VTEP (data plane learning)
  learnRemoteMac(sim, nodeId, innerSrcMac, srcVtepIp, vni, ifaceId, L(`从 VXLAN 封装帧学习内层源 MAC ${innerSrcMac} → VTEP ${srcVtepIp}`, `Learn inner source MAC ${innerSrcMac} → VTEP ${srcVtepIp} from encapsulated frame`));
  sim.emit('proto.decision', {
    node: nodeId,
    data: {
      kind: 'vxlan.learn',
      vni, mac: innerSrcMac, vtep: srcVtepIp,
      note: L(`源 VTEP 学习：内层源 MAC ${innerSrcMac} 位于远端 VTEP ${srcVtepIp}（VNI ${vni}）`, `Source VTEP learning: inner source MAC ${innerSrcMac} is behind remote VTEP ${srcVtepIp} (VNI ${vni})`),
      rfc: 'RFC 7348 §4.1',
    },
  });
  // deliver to local attachment (represented as delivered to VTEP local domain)
  sim.emit('app.recv', {
    node: nodeId, iface: ifaceId, packet: packet.id,
    data: { action: 'vxlan.deliver-inner', vni, innerSrcMac, innerDstMac, innerPacketId: inner.id },
  });
}

export const vxlanActions = {
  'vxlan.unicast'(sim: Sim, args: any) {
    const from = String(args.fromVtep ?? args.from);
    const to = String(args.toVtep ?? args.to);
    const vni = Number(args.vni ?? sim.param('vxlan.vni', 100));
    const innerSrcMac = String(args.innerSrcMac ?? '00:aa:00:00:00:01');
    const innerDstMac = String(args.innerDstMac ?? '00:bb:00:00:00:02');
    learnLocalMac(sim, from, innerSrcMac, vni);
    learnRemoteMac(sim, from, innerDstMac, vtepIp(sim, to), vni, sim.node(from).ifaces[0]?.id ?? '', L('已知远端 MAC，查 VTEP 表得到远端 VTEP', 'Known remote MAC; VTEP table lookup yields remote VTEP'));
    sendVxlanPacket(sim, {
      fromVtep: from, toVtep: to, vni, innerSrcMac, innerDstMac,
      innerSrcIp: String(args.innerSrcIp ?? '10.1.0.1'),
      innerDstIp: String(args.innerDstIp ?? '10.1.0.2'),
      payloadBytes: payloadBytesForText(String(args.payload ?? 'vxlan-data')),
    });
  },
  'vxlan.flood'(sim: Sim, args: any) {
    const from = String(args.fromVtep ?? args.from);
    const vni = Number(args.vni ?? sim.param('vxlan.vni', 100));
    const targets: string[] = args.targets ?? Object.values(sim.state.nodes).filter((n) => n.kind === 'vtep' && n.id !== from).map((n) => n.id);
    const innerSrcMac = String(args.innerSrcMac ?? '00:aa:00:00:00:01');
    const innerDstMac = String(args.innerDstMac ?? (args.broadcast ? 'ff:ff:ff:ff:ff:ff' : '00:cc:00:00:00:99'));
    const mode = String(args.mode ?? 'headend');
    sim.emit('net.flood', {
      node: from, packet: sim.packetId('vxlanflood'),
      data: {
        packetId: 'vxlan-flood',
        reason: args.broadcast ? 'broadcast' : 'unknown-unicast',
        scope: `VNI ${vni}`,
        vteps: targets,
        mode,
      },
    });
    sim.emit('proto.decision', {
      node: from,
      data: {
        kind: 'vxlan.flood',
        vni, targets, mode,
        note: L(
          mode === 'multicast' ? '未知单播/广播：封装到组播组' : `未知单播/广播：头端复制到 ${targets.length} 个远端 VTEP`,
          mode === 'multicast' ? 'Unknown unicast/broadcast: encapsulate to multicast group' : `Unknown unicast/broadcast: head-end replication to ${targets.length} remote VTEPs`,
        ),
        rfc: 'RFC 7348 §4.2',
      },
    });
    targets.forEach((to, idx) => {
      sim.at(idx * 10, () => {
        sendVxlanPacket(sim, {
          fromVtep: from, toVtep: to, vni, innerSrcMac, innerDstMac,
          innerSrcIp: '10.1.0.1', innerDstIp: args.broadcast ? '10.1.0.255' : '10.1.0.99',
          payloadBytes: payloadBytesForText('flood'),
          floods: true,
          innerKind: args.broadcast ? 'arp' : 'icmp',
        });
      });
    });
  },
  'vxlan.learn'(sim: Sim, args: any) {
    const from = String(args.fromVtep ?? args.from);
    const to = String(args.toVtep ?? args.to);
    const vni = Number(args.vni ?? sim.param('vxlan.vni', 100));
    const innerSrcMac = String(args.innerSrcMac ?? '00:aa:00:00:00:01');
    const innerDstMac = String(args.innerDstMac ?? '00:bb:00:00:00:02');
    // After unicast, remote VTEP learns inner source MAC. Send one frame with learn focus.
    sendVxlanPacket(sim, {
      fromVtep: from, toVtep: to, vni, innerSrcMac, innerDstMac,
      innerSrcIp: '10.1.0.1', innerDstIp: '10.1.0.2',
      payloadBytes: payloadBytesForText('learn'),
    });
  },
  'vxlan.mtu'(sim: Sim, args: any) {
    const from = String(args.fromVtep ?? args.from);
    const to = String(args.toVtep ?? args.to);
    const vni = Number(args.vni ?? sim.param('vxlan.vni', 100));
    const innerBytes = Number(args.innerBytes ?? 1500);
    const pathMtu = Number(args.mtu ?? sim.param('vxlan.pathMtu', 1500));
    const needed = innerBytes + VXLAN_OVERHEAD;
    const fits = needed <= pathMtu;
    sim.emit('proto.decision', {
      node: from,
      data: {
        kind: 'vxlan.mtu',
        innerBytes, overheadBytes: VXLAN_OVERHEAD, needed, pathMtu, fits,
        note: L(
          needed > pathMtu
            ? `内层帧 ${innerBytes}B + 封装开销 ${VXLAN_OVERHEAD}B = ${needed}B > 路径 MTU ${pathMtu}B：VTEP 不得分片，丢弃该帧（中间路由器可分片，目的 VTEP 可静默丢弃分片）`
            : `内层帧 ${innerBytes}B + 封装开销 ${VXLAN_OVERHEAD}B = ${needed}B ≤ 路径 MTU ${pathMtu}B：正常封装转发`,
          needed > pathMtu
            ? `Inner frame ${innerBytes}B + overhead ${VXLAN_OVERHEAD}B = ${needed}B exceeds path MTU ${pathMtu}B: VTEP MUST NOT fragment and drops the frame (routers may fragment; destination VTEP may discard fragments)`
            : `Inner frame ${innerBytes}B + overhead ${VXLAN_OVERHEAD}B = ${needed}B fits path MTU ${pathMtu}B`,
        ),
        rfc: 'RFC 7348 §4.3',
      },
    });
    if (!fits) {
      sim.emit('net.drop', {
        node: from,
        data: { reason: 'vxlan-mtu-exceeded', innerBytes, needed, pathMtu, rfc: 'RFC 7348 §4.3' },
      });
      return;
    }
    sendVxlanPacket(sim, {
      fromVtep: from, toVtep: to, vni,
      innerSrcMac: '00:aa:00:00:00:01', innerDstMac: '00:bb:00:00:00:02',
      innerSrcIp: '10.1.0.1', innerDstIp: '10.1.0.2',
      payloadBytes: new Array(Math.max(0, innerBytes - 50)).fill(0x41),
    });
  },
};
