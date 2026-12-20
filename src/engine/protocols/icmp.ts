import type { Localized, Packet } from '../types.ts';
import { findLayer, layerFields, serializeFields, packetContentBytes } from '../packet.ts';
import type { Sim } from '../sim.ts';
import { sendIPv4L3 } from './ipv4.ts';
import { payloadBytesForText } from './helpers.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

export function handleIcmpFrame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const icmp = findLayer(packet, 'icmp', 0);
  const ip = findLayer(packet, 'ipv4', 0);
  if (!icmp || !ip) return;
  const f = layerFields(icmp);
  const ipf = layerFields(ip);
  const type = Number(f['icmp.type']);
  const code = Number(f['icmp.code']);
  const rest = Number(f['icmp.rest']);
  const src = String(ipf['ipv4.src']);
  const dst = String(ipf['ipv4.dst']);
  if (type === 8) {
    sim.emit('app.recv', {
      node: nodeId, iface: ifaceId, packet: packet.id,
      data: { action: 'ping.echo-request', type, code, identifier: (rest >>> 16) & 0xffff, sequence: rest & 0xffff, from: src },
    });
    // send Echo Reply (type 0, code 0), same identifier+sequence and an exact copy of the request data
    sendIPv4L3(sim, {
      fromNode: nodeId,
      dstIp: src,
      proto: 1,
      ttl: Number(sim.param('ipv4.ttl', 64)),
      inner: [{
        defKey: 'icmp',
        values: { 'icmp.type': 0, 'icmp.code': 0, 'icmp.rest': rest },
        payloadBytes: icmp.payloadBytes ? [...icmp.payloadBytes] : [],
      }],
      origin: nodeId,
      target: src,
    });
    return;
  }
  if (type === 0) {
    sim.emit('app.recv', {
      node: nodeId, iface: ifaceId, packet: packet.id,
      data: { action: 'ping.echo-reply', type, code, identifier: (rest >>> 16) & 0xffff, sequence: rest & 0xffff, from: src },
    });
    return;
  }
  if (type === 11) {
    sim.emit('app.recv', {
      node: nodeId, iface: ifaceId, packet: packet.id,
      data: { action: 'traceroute.time-exceeded', type, code, from: src, to: dst, router: src },
    });
    return;
  }
  if (type === 3) {
    sim.emit('app.recv', {
      node: nodeId, iface: ifaceId, packet: packet.id,
      data: { action: 'icmp.destination-unreachable', type, code, from: src, to: dst },
    });
    return;
  }
  sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'icmp.other', type, code } });
}

function originalIpHeaderAnd8(original: Packet): number[] {
  const ip = findLayer(original, 'ipv4', 0);
  if (!ip) return [];
  const ipf = layerFields(ip);
  const headerLen = (Number(ipf['ipv4.ihl']) || 5) * 4;
  const header = serializeFields('ipv4', ipf).slice(0, headerLen);
  const body = ip.payload ? packetContentBytes(ip.payload) : (ip.payloadBytes ?? []);
  return [...header, ...body.slice(0, 8)];
}

export function sendIcmpError(sim: Sim, nodeId: string, dstIp: string, type: number, code: number, original?: Packet, nextHopMtu?: number): void {
  // RFC 792: ICMP error messages carry the original IP header plus the first 64 bits (8 octets) of data.
  const payload = original ? originalIpHeaderAnd8(original) : [];
  // RFC 1191 §4: for Destination Unreachable / Fragmentation Needed (type 3 code 4), the low 16 bits
  // of the normally-unused Rest field carry the Next-Hop MTU.
  const rest = nextHopMtu !== undefined ? (nextHopMtu & 0xffff) : 0;
  sendIPv4L3(sim, {
    fromNode: nodeId,
    dstIp,
    proto: 1,
    ttl: Number(sim.param('ipv4.ttl', 64)),
    inner: [{
      defKey: 'icmp',
      values: { 'icmp.type': type, 'icmp.code': code, 'icmp.rest': rest },
      payloadBytes: payload,
    }],
    origin: nodeId,
    target: dstIp,
  });
}

export function resolveTargetIp(sim: Sim, target: string): string {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(target)) return target;
  const n = sim.state.nodes[target];
  if (n) {
    const iface = n.ifaces.find((i) => i.ip);
    if (iface?.ip) return iface.ip;
  }
  return target;
}

function sendPing(sim: Sim, from: string, toIp: string, seq: number, ttl: number, size = 32): void {
  const ident = 0x1234;
  const payload = payloadBytesForText('abcdefghijklmnopqrstuvwxyz012345'.slice(0, Math.min(size, 32)));
  sim.emit('proto.decision', {
    node: from,
    data: {
      kind: 'ping.probe',
      destination: toIp,
      sequence: seq,
      ttl,
      note: L(`发送 Echo 请求：Identifier=0x${ident.toString(16)}，Sequence=${seq}，TTL=${ttl}`, `Send Echo Request: Identifier=0x${ident.toString(16)}, Sequence=${seq}, TTL=${ttl}`),
      rfc: 'RFC 792',
    },
  });
  sendIPv4L3(sim, {
    fromNode: from,
    dstIp: toIp,
    proto: 1,
    ttl,
    inner: [{
      defKey: 'icmp',
      values: { 'icmp.type': 8, 'icmp.code': 0, 'icmp.rest': ((ident << 16) | (seq & 0xffff)) >>> 0 },
      payloadBytes: payload,
    }],
    origin: from,
    target: toIp,
  });
}

export const icmpActions = {
  ping(sim: Sim, args: any) {
    const from = String(args.from);
    const toIp = resolveTargetIp(sim, String(args.to));
    const count = Number(args.count ?? 1);
    const ttl = Number(args.ttl ?? sim.param('ipv4.ttl', 64));
    const size = Number(args.size ?? sim.param('ping.size', 32));
    for (let i = 0; i < count; i++) {
      sim.at(i * 200, () => sendPing(sim, from, toIp, i + 1, ttl, size));
    }
  },
  traceroute(sim: Sim, args: any) {
    const from = String(args.from);
    const toIp = resolveTargetIp(sim, String(args.to));
    const maxHops = Number(args.maxHops ?? sim.param('traceroute.maxHops', 4));
    for (let ttl = 1; ttl <= maxHops; ttl++) {
      const probeTtl = ttl;
      sim.at((ttl - 1) * 250, () => {
        sim.emit('explain.marker', {
          node: from,
          data: { text: L(`Traceroute 第 ${probeTtl} 跳探测：TTL=${probeTtl}`, `Traceroute hop ${probeTtl} probe: TTL=${probeTtl}`) },
        });
        sendPing(sim, from, toIp, probeTtl, probeTtl);
      });
    }
  },
  'icmp.unreachable'(sim: Sim, args: any) {
    const from = String(args.from);
    const toIp = resolveTargetIp(sim, String(args.to));
    const code = Number(args.code ?? 3);
    sendIcmpError(sim, from, toIp, 3, code);
  },
  'ipv4.drop'(sim: Sim, args: any) {
    const node = String(args.node);
    const reason = String(args.reason ?? 'acl');
    sim.emit('net.drop', { node, data: { reason, injected: true } });
  },
};
