import type { Localized, Packet } from '../types.ts';
import {
  buildPacket, clonePacket, findField, findLayer, layerFields, setField,
  sameSubnet, recomputeIPv4Checksum, recomputeEthernetFcs, intToIp, ipToInt, checksum16, serializeFields,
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
  const dst = String(fields['ipv4.dst']);
  const src = String(fields['ipv4.src']);
  const node = sim.node(nodeId);
  const isLocal = node.ifaces.some((i) => i.ip === dst) || dst === '255.255.255.255' || (node.kind === 'router' && (dst.startsWith('224.') || dst.startsWith('239.')));
  if (isLocal) {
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
  // fragmentation check against link MTU
  const linkInfo = sim.linkForIface(nodeId, outIfaceKey);
  const mtu = linkInfo?.link.mtu ?? 1500;
  const totalLen = Number(layerFields(fwdIp)['ipv4.totalLen']);
  if (totalLen > mtu) {
    const fragments = fragmentIPv4Packet(sim, fwd, mtu, nodeId);
    if (fragments.length === 0) return;
    for (const frag of fragments) {
      resolveArp(sim, nodeId, dst, (dstMac) => {
        const eth = frag.layers[0];
        setField(eth, 'eth.dst', dstMac);
        setField(eth, 'eth.src', sim.macOf(nodeId, outIfaceKey));
        sim.transmit({
          packet: frag, fromNode: nodeId, iface: outIfaceKey,
          onArrive: (s, n, i) => dispatchFrame(s, n, i, frag),
        });
      });
    }
    return;
  }
  resolveArp(sim, nodeId, dst, (dstMac) => {
    const eth = fwd.layers[0];
    setField(eth, 'eth.dst', dstMac);
    setField(eth, 'eth.src', sim.macOf(nodeId, outIfaceKey));
    sim.transmit({
      packet: fwd, fromNode: nodeId, iface: outIfaceKey,
      onArrive: (s, n, i) => dispatchFrame(s, n, i, fwd),
    });
  });
}

export function fragmentIPv4Packet(sim: Sim, packet: Packet, mtu: number, nodeId: string): Packet[] {
  const ip = findLayer(packet, 'ipv4', 0)!;
  const fields = layerFields(ip);
  const totalLen = Number(fields['ipv4.totalLen']);
  if (totalLen <= mtu) return [packet];
  const flags = Number(fields['ipv4.flags']);
  const df = (flags & 2) !== 0;
  if (df) {
    sim.emit('net.drop', { node: nodeId, packet: packet.id, data: { packetId: packet.id, reason: 'mtu-df', mtu, totalLen } });
    return [];
  }
  const headerLen = Number(fields['ipv4.ihl']) * 4 || 20;
  const payloadLen = totalLen - headerLen;
  const maxPayload = Math.floor((mtu - headerLen) / 8) * 8;
  if (maxPayload <= 0) {
    sim.emit('net.drop', { node: nodeId, packet: packet.id, data: { packetId: packet.id, reason: 'mtu-too-small', mtu } });
    return [];
  }
  const frags: Packet[] = [];
  const baseOffset = Number(fields['ipv4.fragOffset']) * 8;
  let offset = 0;
  let idx = 0;
  while (offset < payloadLen) {
    const chunk = Math.min(maxPayload, payloadLen - offset);
    const more = offset + chunk < payloadLen;
    const frag = clonePacket(packet, `${packet.id}-f${idx + 1}`);
    const fip = findLayer(frag, 'ipv4', 0)!;
    setField(fip, 'ipv4.totalLen', headerLen + chunk);
    setField(fip, 'ipv4.flags', more ? 4 : 0); // MF bit
    setField(fip, 'ipv4.fragOffset', Math.floor((baseOffset + offset) / 8));
    recomputeIPv4Checksum(fip);
    frags.push(frag);
    sim.emit('proto.decision', {
      node: nodeId,
      packet: frag.id,
      data: {
        kind: 'ipv4.fragment',
        fragment: idx + 1,
        offsetBytes: baseOffset + offset,
        payloadBytes: chunk,
        mf: more,
        mtu,
        note: L(`分片 ${idx + 1}：偏移 ${baseOffset + offset} 字节，MF=${more ? 1 : 0}`, `Fragment ${idx + 1}: offset ${baseOffset + offset} bytes, MF=${more ? 1 : 0}`),
        rfc: 'RFC 791 §3.1',
      },
    });
    offset += chunk;
    idx++;
  }
  return frags;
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
