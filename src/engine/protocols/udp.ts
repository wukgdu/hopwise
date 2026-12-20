import type { Localized, Packet } from '../types.ts';
import { findLayer, layerFields, verifyTransportChecksum } from '../packet.ts';
import type { Sim } from '../sim.ts';
import { sendIPv4L3 } from './ipv4.ts';
import { payloadBytesForText } from './helpers.ts';
import { handleVxlanFrame } from './vxlan.ts';
import { handleDhcpFrame } from './dhcp.ts';
import { handleRipFrame } from './rip.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

export function sendUdpL3(
  sim: Sim,
  opts: { fromNode: string; dstIp: string; srcPort: number; dstPort: number; payloadBytes?: number[]; ttl?: number; origin?: string; target?: string },
): void {
  const payload = opts.payloadBytes ?? payloadBytesForText('udp');
  sendIPv4L3(sim, {
    fromNode: opts.fromNode,
    dstIp: opts.dstIp,
    proto: 17,
    ttl: opts.ttl ?? Number(sim.param('ipv4.ttl', 64)),
    inner: [{
      defKey: 'udp',
      values: {
        'udp.srcPort': opts.srcPort,
        'udp.dstPort': opts.dstPort,
        'udp.length': 8 + payload.length,
        'udp.checksum': 0,
      },
      payloadBytes: payload,
    }],
    origin: opts.origin,
    target: opts.target,
  });
}

export function handleUdpFrame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const udp = findLayer(packet, 'udp', 0);
  const ip = findLayer(packet, 'ipv4', 0);
  if (!udp) return;
  const f = layerFields(udp);
  const srcPort = Number(f['udp.srcPort']);
  const dstPort = Number(f['udp.dstPort']);
  const srcIp = ip ? String(layerFields(ip)['ipv4.src']) : '';
  const dstIp = ip ? String(layerFields(ip)['ipv4.dst']) : '';
  if (ip && !verifyTransportChecksum(udp, srcIp, dstIp, 17)) {
    sim.emit('net.drop', { node: nodeId, iface: ifaceId, packet: packet.id, data: { packetId: packet.id, reason: 'bad-udp-checksum', src: srcIp, dst: dstIp } });
    return;
  }
  sim.emit('app.recv', {
    node: nodeId, iface: ifaceId, packet: packet.id,
    data: { action: 'udp.recv', srcPort, dstPort, srcIp, checksum: f['udp.checksum'] },
  });
  if (dstPort === 4789) {
    handleVxlanFrame(sim, nodeId, ifaceId, packet);
    return;
  }
  if (dstPort === 67 || dstPort === 68) {
    handleDhcpFrame(sim, nodeId, ifaceId, packet);
    return;
  }
  if (dstPort === 520) {
    handleRipFrame(sim, nodeId, ifaceId, packet);
  }
}

export const udpActions = {
  'udp.send'(sim: Sim, args: any) {
    const from = String(args.from);
    const to = String(args.to);
    const dstIp = /^\d+\.\d+\.\d+\.\d+$/.test(to) ? to : sim.node(to).ifaces.find((i) => i.ip)?.ip ?? to;
    const srcPort = Number(args.srcPort ?? 50000);
    const dstPort = Number(args.dstPort ?? 9);
    sendUdpL3(sim, {
      fromNode: from, dstIp, srcPort, dstPort,
      payloadBytes: payloadBytesForText(String(args.payload ?? 'hopwise')),
      origin: from, target: dstIp,
    });
  },
};
