import type { Localized, Packet } from '../types.ts';
import type { Sim } from '../sim.ts';
import { makeEthFrame } from './helpers.ts';
import { dispatchFrame } from './dispatch.ts';
import { learnMac, macAge } from './ethernet.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

function dummyFrame(sim: Sim, srcMac: string, dstMac: string, srcIp: string, dstIp: string, seq = 1): Packet {
  return makeEthFrame(sim, {
    dstMac, srcMac, etherType: 0x0800,
    inner: [
      {
        defKey: 'ipv4',
        values: {
          'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.dscp': 0, 'ipv4.ecn': 0,
          'ipv4.totalLen': 32, 'ipv4.id': seq, 'ipv4.flags': 0, 'ipv4.fragOffset': 0,
          'ipv4.ttl': 64, 'ipv4.proto': 17, 'ipv4.src': srcIp, 'ipv4.dst': dstIp,
        },
      },
      { defKey: 'udp', values: { 'udp.srcPort': 50000 + seq, 'udp.dstPort': 9, 'udp.length': 12, 'udp.checksum': 0 } },
    ],
    payloadBytes: [0x44, 0x45, 0x4d, 0x4f],
  });
}

function sendL2(sim: Sim, from: string, packet: Packet): void {
  const iface = sim.iface(from)?.id;
  if (!iface) return;
  sim.emit('app.send', { node: from, iface, packet: packet.id, data: { action: 'ethernet.send', dstMac: packet.layers[0].fields.find((f) => f.id === 'eth.dst')?.value } });
  sim.transmit({ packet, fromNode: from, iface, onArrive: (s, n, i) => dispatchFrame(s, n, i, packet) });
}

export const ethernetActions = {
  'ethernet.unknown-unicast'(sim: Sim, args: any) {
    const from = String(args.from);
    const to = String(args.to);
    const dstMac = args.dstMac ? String(args.dstMac) : sim.macOf(to);
    const srcIp = sim.ipOf(from) ?? '10.0.0.1';
    const dstIp = sim.ipOf(to) ?? '10.0.0.2';
    sim.emit('explain.marker', { node: from, data: { text: L(`发送单播帧到 ${dstMac}；交换机 MAC 表未知该目的 MAC，将泛洪`, `Send unicast frame to ${dstMac}; switch MAC table has no entry, so flood`) } });
    sendL2(sim, from, dummyFrame(sim, sim.macOf(from), dstMac, srcIp, dstIp, 1));
  },
  'ethernet.known-unicast'(sim: Sim, args: any) {
    const from = String(args.from);
    const to = String(args.to);
    const dstMac = args.dstMac ? String(args.dstMac) : sim.macOf(to);
    const srcIp = sim.ipOf(from) ?? '10.0.0.2';
    const dstIp = sim.ipOf(to) ?? '10.0.0.1';
    sim.emit('explain.marker', { node: from, data: { text: L(`发送单播帧到 ${dstMac}；交换机 MAC 表命中，仅从对应端口转发`, `Send unicast frame to ${dstMac}; switch MAC table hits, forward only to matched port`) } });
    sendL2(sim, from, dummyFrame(sim, sim.macOf(from), dstMac, srcIp, dstIp, 2));
  },
  'ethernet.broadcast'(sim: Sim, args: any) {
    const from = String(args.from);
    const srcIp = sim.ipOf(from) ?? '10.0.0.1';
    sim.emit('explain.marker', { node: from, data: { text: L('发送广播帧（目的 MAC ff:ff:ff:ff:ff:ff），交换机在 VLAN 内泛洪', 'Send broadcast frame (dst MAC ff:ff:ff:ff:ff:ff); switch floods within VLAN') } });
    sendL2(sim, from, dummyFrame(sim, sim.macOf(from), 'ff:ff:ff:ff:ff:ff', srcIp, '255.255.255.255', 3));
  },
  'ethernet.age'(sim: Sim, args: any) {
    const switches = args.switch ? [String(args.switch)] : Object.values(sim.state.nodes).filter((n) => n.kind === 'switch').map((n) => n.id);
    for (const sw of switches) {
      sim.emit('explain.marker', { node: sw, data: { text: L(`MAC 老化扫描（阈值 ${sim.param('mac.ageSeconds', 300)}s）`, `MAC aging scan (threshold ${sim.param('mac.ageSeconds', 300)}s)`) } });
      macAge(sim, sw, args.ageSeconds);
    }
  },
  'ethernet.learn'(sim: Sim, args: any) {
    const sw = String(args.switch);
    const mac = String(args.mac ?? sim.macOf(String(args.from)));
    const port = String(args.port ?? sim.iface(sw)?.id ?? 'port1');
    learnMac(sim, sw, mac, port, Number(args.vid ?? 1));
  },
};
