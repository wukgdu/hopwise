import type { Localized, Packet } from '../types.ts';
import {
  buildPacket, clonePacket, findField, findLayer, layerFields, setField,
  sameSubnet, recomputeIPv4Checksum, recomputeEthernetFcs, intToIp, ipToInt, checksum16, serializeFields,
  packetContentBytes, layerHeaderBytes,
} from '../packet.ts';
import { packetDefs } from '../defs.ts';
import type { Sim } from '../sim.ts';
import { makeEthFrame, payloadBytesForText } from './helpers.ts';
import { resolveArp } from './arp.ts';
import { dispatchFrame } from './dispatch.ts';
import { handleIcmpFrame, sendIcmpError } from './icmp.ts';
import { handleTcpFrame } from './tcp.ts';
import { handleUdpFrame } from './udp.ts';
import { handleOspfFrame } from './ospf.ts';
import { handleBgpFrame } from './bgp.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

export interface InnerSpec {
  defKey: string;
  values?: Record<string, number | string>;
  payloadBytes?: number[];
  computed?: Record<string, number | string>;
}

export interface SendIPv4Options {
  fromNode: string;
  dstIp: string;
  proto: number;
  inner: InnerSpec[];
  payloadBytes?: number[];
  ttl?: number;
  df?: boolean;
  identification?: number;
  srcIface?: string;
  origin?: string;
  target?: string;
  /** override l4 checksum computation after build */
  afterBuild?: (packet: Packet) => void;
  /** simulate link drop before arrival (used by TCP retransmission demo) */
  dropBeforeArrive?: boolean;
}

const idCounters = new WeakMap<Sim, number>();
export function nextIpv4Id(sim: Sim): number {
  let n = (idCounters.get(sim) ?? 0) + 1;
  n &= 0xffff;
  if (n === 0) n = 1;
  idCounters.set(sim, n);
  return n;
}

function innerBits(inner: InnerSpec[], payloadBytes?: number[]): number {
  let bits = 0;
  for (const s of inner) {
    const def = packetDefs[s.defKey];
    if (!def) throw new Error(`Unknown inner def ${s.defKey}`);
    bits += def.headerBits + (s.payloadBytes?.length ?? 0) * 8;
  }
  if (payloadBytes) bits += payloadBytes.length * 8;
  return bits;
}

export function buildIpv4Layers(
  sim: Sim,
  opts: {
    srcIp: string; dstIp: string; proto: number; ttl: number; id: number;
    inner: InnerSpec[]; payloadBytes?: number[]; df?: boolean;
    flags?: number; fragOffset?: number;
  },
): import('../types.ts').Layer {
  const inner = opts.inner;
  const payloadBits = innerBits(inner, opts.payloadBytes);
  const totalLen = 20 + payloadBits / 8;
  const flags = opts.flags ?? (opts.df ? 2 : 0);
  const specs: any[] = [
    {
      defKey: 'ipv4',
      values: {
        'ipv4.version': 4,
        'ipv4.ihl': 5,
        'ipv4.dscp': 0,
        'ipv4.ecn': 0,
        'ipv4.totalLen': totalLen,
        'ipv4.id': opts.id & 0xffff,
        'ipv4.flags': flags,
        'ipv4.fragOffset': opts.fragOffset ?? 0,
        'ipv4.ttl': opts.ttl,
        'ipv4.proto': opts.proto,
        'ipv4.src': opts.srcIp,
        'ipv4.dst': opts.dstIp,
      },
    },
    ...inner.map((s) => ({ ...s })),
  ];
  const p = buildPacket(sim.packetId('ipv4tmp'), specs);
  return p.layers.find((l) => l.proto === 'ipv4')!;
}

/** Send an L3 packet from a node to an IPv4 destination; handles ARP and framing. */
export function sendIPv4L3(sim: Sim, opts: SendIPv4Options): void {
  const node = sim.node(opts.fromNode);
  resolveArp(sim, opts.fromNode, opts.dstIp, (dstMac, ifaceId) => {
    const srcIface = opts.srcIface ? sim.iface(opts.fromNode, opts.srcIface) ?? sim.iface(opts.fromNode, ifaceId) : sim.iface(opts.fromNode, ifaceId);
    const srcIp = srcIface?.ip;
    if (!srcIp) {
      sim.emit('net.drop', { node: opts.fromNode, data: { reason: 'no-source-ip', dest: opts.dstIp } });
      return;
    }
    const ttl = opts.ttl ?? Number(sim.param('ipv4.ttl', 64));
    const id = opts.identification ?? nextIpv4Id(sim);
    const packet = makeEthFrame(sim, {
      dstMac,
      srcMac: sim.macOf(opts.fromNode, srcIface!.id),
      etherType: 0x0800,
      inner: [
        {
          defKey: 'ipv4',
          values: {
            'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.dscp': 0, 'ipv4.ecn': 0,
            'ipv4.totalLen': 20 + innerBits(opts.inner, opts.payloadBytes) / 8,
            'ipv4.id': id & 0xffff,
            'ipv4.flags': opts.df ? 2 : 0,
            'ipv4.fragOffset': 0,
            'ipv4.ttl': ttl,
            'ipv4.proto': opts.proto,
            'ipv4.src': srcIp,
            'ipv4.dst': opts.dstIp,
            'ipv4.checksum': 0,
          },
        },
        ...opts.inner,
      ],
    });
    // recompute IPv4 checksum after build (buildPacket auto wins only if not provided; we set 0)
    const ipLayer = findLayer(packet, 'ipv4', 0);
    if (ipLayer) recomputeIPv4Checksum(ipLayer);
    // compute TCP/UDP checksum using pseudo-header
    const l4 = opts.inner[0];
    if (l4 && (l4.defKey === 'udp' || l4.defKey === 'tcp')) {
      const layer = findLayer(packet, l4.defKey as any, 0);
      if (layer) {
        const proto = l4.defKey;
        const pfields = layerFields(layer);
        pfields[`${proto}.checksum`] = 0;
        const header = serializeFields(proto, pfields);
        const pseudo = [
          ...ipBytes(ipToInt(srcIp)), ...ipBytes(ipToInt(opts.dstIp)), 0, opts.proto,
          ((header.length + (l4.payloadBytes?.length ?? 0) + (opts.payloadBytes?.length ?? 0)) >> 8) & 0xff,
          (header.length + (l4.payloadBytes?.length ?? 0) + (opts.payloadBytes?.length ?? 0)) & 0xff,
        ];
        let sum = checksum16([...pseudo, ...header, ...(l4.payloadBytes ?? []), ...(opts.payloadBytes ?? [])]);
        if (proto === 'udp' && sum === 0) sum = 0xffff;
        setField(layer, `${proto}.checksum`, sum);
      }
    }
    recomputeEthernetFcs(packet);
    opts.afterBuild?.(packet);
    sim.emit('app.send', { node: opts.fromNode, iface: srcIface!.id, packet: packet.id, data: { action: `ipv4.send`, proto: opts.proto, dst: opts.dstIp } });
    if (opts.dropBeforeArrive) {
      const linkInfo = sim.linkForIface(opts.fromNode, srcIface!.id);
      const delay = linkInfo?.link.delayMs ?? 10;
      sim.emit('net.tx', {
        node: opts.fromNode, iface: srcIface!.id, link: linkInfo?.link.id, packet: packet.id,
        data: { packet, fromNode: opts.fromNode, toNode: linkInfo?.peerNode, linkId: linkInfo?.link.id, iface: srcIface!.id, arriveT: sim.now + delay },
      });
      sim.schedule(sim.now + Math.max(1, delay / 2), () => {
        sim.emit('net.drop', { node: opts.fromNode, link: linkInfo?.link.id, packet: packet.id, data: { packetId: packet.id, reason: 'loss', packet } });
      });
      return;
    }
    sim.transmit({
      packet, fromNode: opts.fromNode, iface: srcIface!.id,
      origin: opts.origin ?? opts.fromNode, target: opts.target,
      onArrive: (s, n, i) => dispatchFrame(s, n, i, packet),
    });
  });
}

function ipBytes(n: number): number[] {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}

export function handleIpv4Frame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const ipLayer = findLayer(packet, 'ipv4', 0);
  if (!ipLayer) return;
  const fields = layerFields(ipLayer);
  if (checksum16(serializeFields('ipv4', fields)) !== 0) {
    sim.emit('net.drop', {
      node: nodeId, iface: ifaceId, packet: packet.id,
      data: { packetId: packet.id, reason: 'bad-ipv4-checksum', src: fields['ipv4.src'], dst: fields['ipv4.dst'] },
    });
    return;
  }
  const dst = String(fields['ipv4.dst']);
  const src = String(fields['ipv4.src']);
  const node = sim.node(nodeId);
  const isLocal = node.ifaces.some((i) => i.ip === dst) || dst === '255.255.255.255' || (node.kind === 'router' && (dst.startsWith('224.') || dst.startsWith('239.')));
  if (isLocal) {
    if (tryReassemble(sim, nodeId, ifaceId, packet, ipLayer, fields)) return;
    deliverLocal(sim, nodeId, ifaceId, packet, ipLayer);
    return;
  }
  if (node.kind !== 'router') {
    sim.emit('net.drop', { node: nodeId, iface: ifaceId, packet: packet.id, data: { packetId: packet.id, reason: 'not-router', dest: dst } });
    return;
  }
  // Router: process TTL
  const ttl = Number(fields['ipv4.ttl']);
  if (ttl <= 1) {
    sim.emit('proto.decision', {
      node: nodeId, iface: ifaceId, packet: packet.id,
      data: {
        kind: 'ipv4.ttl-expired',
        destination: dst, ttl,
        note: L(`TTL=${ttl} 到达后减为 0：丢弃报文并回送 ICMP Time Exceeded，不再查找路由/分片`, `TTL=${ttl} decrements to 0: drop and send ICMP Time Exceeded; no route lookup or fragmentation`),
        rfc: 'RFC 791 §3.1 / RFC 792',
      },
    });
    sim.emit('net.drop', {
      node: nodeId, iface: ifaceId, packet: packet.id,
      data: { packetId: packet.id, reason: 'ttl-expired', src, dst, ttl },
    });
    // ICMP Time Exceeded (type 11, code 0), unless disabled
    if (sim.param('icmp.enabled', true) !== false) {
      sendIcmpError(sim, nodeId, src, 11, 0, packet);
    }
    return;
  }
  // route lookup
  const route = sim.routeLookup(nodeId, dst);
  if (!route) {
    sim.emit('net.drop', { node: nodeId, iface: ifaceId, packet: packet.id, data: { packetId: packet.id, reason: 'no-route', src, dst } });
    if (sim.param('icmp.enabled', true) !== false) {
      sendIcmpError(sim, nodeId, src, 3, 0, packet);
    }
    return;
  }
  // record routing decision
  sim.emit('proto.decision', {
    node: nodeId,
    iface: ifaceId,
    packet: packet.id,
    data: {
      kind: 'ipv4.route',
      destination: dst,
      matchedPrefix: route.row?.cells.prefix,
      nextHop: route.nextHop,
      outIface: route.iface,
      ttlBefore: ttl,
      ttlAfter: ttl - 1,
      rfc: 'RFC 791 §3.1',
      note: L(
        `最长前缀匹配 ${route.row?.cells.prefix ?? '(connected)'}；下一跳 ${route.nextHop}，TTL ${ttl} → ${ttl - 1}`,
        `Longest prefix match ${route.row?.cells.prefix ?? '(connected)'}; next hop ${route.nextHop}, TTL ${ttl} → ${ttl - 1}`,
      ),
    },
  });
  const outIfaceKey = sim.resolveNextHopInterface(nodeId, route.nextHop, route.iface);
  if (!outIfaceKey) {
    sim.emit('net.drop', { node: nodeId, packet: packet.id, data: { packetId: packet.id, reason: 'no-route' } });
    return;
  }
  // copy and decrement TTL / recompute checksum
  const fwd = clonePacket(packet, packet.id);
  const fwdIp = findLayer(fwd, 'ipv4', 0)!;
  setField(fwdIp, 'ipv4.ttl', ttl - 1);
  recomputeIPv4Checksum(fwdIp);
  recomputeEthernetFcs(fwd);
  // fragmentation check against link MTU
  const linkInfo = sim.linkForIface(nodeId, outIfaceKey);
  const mtu = linkInfo?.link.mtu ?? 1500;
  const totalLen = Number(layerFields(fwdIp)['ipv4.totalLen']);
  if (totalLen > mtu) {
    const fragments = fragmentIPv4Packet(sim, fwd, mtu, nodeId);
    if (fragments.length === 0) return;
    resolveArp(sim, nodeId, dst, (dstMac) => {
      for (const frag of fragments) {
        const eth = frag.layers[0];
        setField(eth, 'eth.dst', dstMac);
        setField(eth, 'eth.src', sim.macOf(nodeId, outIfaceKey));
        recomputeEthernetFcs(frag);
        sim.transmit({
          packet: frag, fromNode: nodeId, iface: outIfaceKey,
          onArrive: (s, n, i) => dispatchFrame(s, n, i, frag),
        });
      }
    });
    return;
  }
  resolveArp(sim, nodeId, dst, (dstMac) => {
    const eth = fwd.layers[0];
    setField(eth, 'eth.dst', dstMac);
    setField(eth, 'eth.src', sim.macOf(nodeId, outIfaceKey));
    recomputeEthernetFcs(fwd);
    sim.transmit({
      packet: fwd, fromNode: nodeId, iface: outIfaceKey,
      onArrive: (s, n, i) => dispatchFrame(s, n, i, fwd),
    });
  });
}

function ipv4PayloadOf(ip: import('../types.ts').Layer): number[] {
  if (ip.payload) return packetContentBytes(ip.payload);
  return ip.payloadBytes ? [...ip.payloadBytes] : [];
}

function layerSpecOf(layer: import('../types.ts').Layer): { defKey: string; values: Record<string, number | string> } {
  const values = layerFields(layer);
  if (layer.proto === 'ethernet') delete values['eth.fcs'];
  return { defKey: layer.defKey ?? layer.proto, values };
}

export function fragmentIPv4Packet(sim: Sim, packet: Packet, mtu: number, nodeId: string): Packet[] {
  const ipIndex = packet.layers.findIndex((l) => l.proto === 'ipv4');
  if (ipIndex < 0) return [packet];
  const ip = packet.layers[ipIndex];
  const fields = layerFields(ip);
  const totalLen = Number(fields['ipv4.totalLen']);
  if (totalLen <= mtu) return [packet];
  const flags = Number(fields['ipv4.flags']);
  const df = (flags & 2) !== 0;
  if (df) {
    sim.emit('net.drop', { node: nodeId, packet: packet.id, data: { packetId: packet.id, reason: 'mtu-df', mtu, totalLen } });
    if (sim.param('icmp.enabled', true) !== false) {
      const src = String(fields['ipv4.src'] ?? '');
      if (src) sendIcmpError(sim, nodeId, src, 3, 4, packet, mtu);
    }
    return [];
  }
  const headerLen = Number(fields['ipv4.ihl']) * 4 || 20;
  const payloadLen = Math.max(0, totalLen - headerLen);
  const maxPayload = Math.floor((mtu - headerLen) / 8) * 8;
  if (maxPayload <= 0) {
    sim.emit('net.drop', { node: nodeId, packet: packet.id, data: { packetId: packet.id, reason: 'mtu-too-small', mtu } });
    return [];
  }
  // Real payload bytes: first fragment carries the transport header (e.g. UDP 8 bytes),
  // later fragments carry only the remaining data bytes.
  let rawPayload = ipv4PayloadOf(ip);
  if (rawPayload.length < payloadLen) rawPayload = [...rawPayload, ...new Array(payloadLen - rawPayload.length).fill(0)];
  else if (rawPayload.length > payloadLen) rawPayload = rawPayload.slice(0, payloadLen);
  const transport = ip.payload;
  const transportHeaderLen = transport ? layerHeaderBytes(transport).length : 0;
  const outerSpecs = packet.layers.slice(0, ipIndex).map(layerSpecOf);
  const frags: Packet[] = [];
  const baseOffset = Number(fields['ipv4.fragOffset']) * 8;
  let offset = 0;
  let idx = 0;
  while (offset < payloadLen) {
    const chunk = Math.min(maxPayload, payloadLen - offset);
    const more = offset + chunk < payloadLen;
    const ipValues = { ...fields };
    delete ipValues['ipv4.checksum'];
    ipValues['ipv4.totalLen'] = headerLen + chunk;
    ipValues['ipv4.flags'] = (flags & 3) | (more ? 4 : 0);
    ipValues['ipv4.fragOffset'] = Math.floor((baseOffset + offset) / 8);
    const specs: any[] = [...outerSpecs, { defKey: 'ipv4', values: ipValues }];
    if (offset === 0 && transport && chunk >= transportHeaderLen && transportHeaderLen > 0) {
      const tValues = layerFields(transport);
      specs.push({
        defKey: transport.defKey ?? transport.proto,
        values: tValues,
        payloadBytes: rawPayload.slice(transportHeaderLen, chunk),
      });
    } else {
      specs[specs.length - 1].payloadBytes = rawPayload.slice(offset, offset + chunk);
    }
    const frag = buildPacket(`${packet.id}-f${idx + 1}`, specs);
    frags.push(frag);
    sim.emit('proto.decision', {
      node: nodeId,
      packet: frag.id,
      data: {
        kind: 'ipv4.fragment',
        fragment: idx + 1,
        offsetBytes: baseOffset + offset,
        payloadBytes: chunk,
        hasTransportHeader: offset === 0 && !!transport && chunk >= transportHeaderLen,
        mf: more,
        mtu,
        note: L(
          `分片 ${idx + 1}：偏移 ${baseOffset + offset} 字节，载荷 ${chunk} 字节，MF=${more ? 1 : 0}${offset === 0 && transport ? '（携带传输层首部）' : '（仅数据）'}`,
          `Fragment ${idx + 1}: offset ${baseOffset + offset} bytes, ${chunk} bytes payload, MF=${more ? 1 : 0}${offset === 0 && transport ? ' (with transport header)' : ' (data only)'}`,
        ),
        rfc: 'RFC 791 §3.1',
      },
    });
    offset += chunk;
    idx++;
  }
  return frags;
}

// ---- IPv4 destination reassembly ----
interface ReassemblyBuffer {
  pieces: Array<{ offset: number; bytes: number[] }>;
  firstPacket?: Packet;
  totalLength?: number;
}
const reassemblyBuffers = new WeakMap<Sim, Map<string, ReassemblyBuffer>>();

function tryReassemble(sim: Sim, nodeId: string, ifaceId: string, packet: Packet, ipLayer: import('../types.ts').Layer, fields: Record<string, number | string>): boolean {
  const flags = Number(fields['ipv4.flags'] ?? 0);
  const mf = (flags & 4) !== 0;
  const fragOffset = Number(fields['ipv4.fragOffset'] ?? 0) * 8;
  if (!mf && fragOffset === 0) return false;
  const key = `${nodeId}|${fields['ipv4.src']}|${fields['ipv4.dst']}|${fields['ipv4.id']}|${fields['ipv4.proto']}`;
  let map = reassemblyBuffers.get(sim);
  if (!map) { map = new Map(); reassemblyBuffers.set(sim, map); }
  let buf = map.get(key);
  if (!buf) { buf = { pieces: [] }; map.set(key, buf); }
  const bytes = ipv4PayloadOf(ipLayer);
  buf.pieces.push({ offset: fragOffset, bytes });
  if (fragOffset === 0 && !buf.firstPacket) buf.firstPacket = packet;
  if (!mf) buf.totalLength = fragOffset + bytes.length;
  if (buf.totalLength === undefined || !buf.firstPacket) return true;
  // Check contiguous coverage from 0 to totalLength
  const sorted = [...buf.pieces].sort((a, b) => a.offset - b.offset);
  let covered = 0;
  for (const piece of sorted) {
    if (piece.offset > covered) break;
    covered = Math.max(covered, piece.offset + piece.bytes.length);
  }
  if (covered < buf.totalLength) return true;
  const total = buf.totalLength;
  const raw = new Array<number>(total).fill(0);
  const filled = new Array<boolean>(total).fill(false);
  for (const piece of sorted) {
    for (let i = 0; i < piece.bytes.length && piece.offset + i < total; i++) {
      raw[piece.offset + i] = piece.bytes[i];
      filled[piece.offset + i] = true;
    }
  }
  map.delete(key);
  const first = buf.firstPacket;
  const firstIpIndex = first.layers.findIndex((l) => l.proto === 'ipv4');
  const firstIp = first.layers[firstIpIndex];
  const firstFields = layerFields(firstIp);
  const headerLen = Number(firstFields['ipv4.ihl']) * 4 || 20;
  const outerSpecs = first.layers.slice(0, firstIpIndex).map(layerSpecOf);
  const ipValues = { ...firstFields };
  delete ipValues['ipv4.checksum'];
  ipValues['ipv4.totalLen'] = headerLen + total;
  ipValues['ipv4.flags'] = Number(firstFields['ipv4.flags']) & ~4;
  ipValues['ipv4.fragOffset'] = 0;
  const specs: any[] = [...outerSpecs, { defKey: 'ipv4', values: ipValues }];
  if (firstIp.payload) {
    const transport = firstIp.payload;
    const tHeaderLen = layerHeaderBytes(transport).length;
    specs.push({
      defKey: transport.defKey ?? transport.proto,
      values: layerFields(transport),
      payloadBytes: raw.slice(tHeaderLen),
    });
  } else {
    specs[specs.length - 1].payloadBytes = raw;
  }
  const baseId = first.id.replace(/-f\d+$/, '');
  const reassembled = buildPacket(baseId === first.id ? `${first.id}-reassembled` : baseId, specs);
  sim.emit('proto.decision', {
    node: nodeId, iface: ifaceId, packet: reassembled.id,
    data: {
      kind: 'ipv4.reassemble',
      fragments: buf.pieces.length,
      totalBytes: total,
      note: L(`按标识 ${fields['ipv4.id']}、源/目的地址与协议重组 ${buf.pieces.length} 个分片，共 ${total} 字节`, `Reassembled ${buf.pieces.length} fragments by Identification ${fields['ipv4.id']}, src/dst and protocol (${total} bytes)`),
      rfc: 'RFC 791 §3.1 / RFC 1122 §3.3.2',
    },
  });
  deliverLocal(sim, nodeId, ifaceId, reassembled, findLayer(reassembled, 'ipv4', 0)!);
  return true;
}

function deliverLocal(sim: Sim, nodeId: string, ifaceId: string, packet: Packet, ipLayer: any): void {
  const proto = Number(layerFields(ipLayer)['ipv4.proto']);
  const hasBgp = packet.layers.some((l) => l.proto === 'bgp');
  switch (proto) {
    case 1: {
      handleIcmpFrame(sim, nodeId, ifaceId, packet);
      break;
    }
    case 6: {
      if (hasBgp) handleBgpFrame(sim, nodeId, ifaceId, packet);
      else handleTcpFrame(sim, nodeId, ifaceId, packet);
      break;
    }
    case 17: {
      handleUdpFrame(sim, nodeId, ifaceId, packet);
      break;
    }
    case 89: {
      handleOspfFrame(sim, nodeId, ifaceId, packet);
      break;
    }
    default:
      sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { proto } });
  }
}

export { deliverLocal };
