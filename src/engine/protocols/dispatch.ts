import type { Packet } from '../types.ts';
import type { Sim } from '../sim.ts';
import { effectiveEtherType } from './helpers.ts';
import { switchForward } from './ethernet.ts';
import { dispatchArpFrame } from './arp.ts';
import { handleIpv4Frame } from './ipv4.ts';
import { handleIpv6Frame } from './ipv6.ts';
import { handleBpduFrame } from './stp.ts';
import { handleLacpFrame } from './lacp.ts';
import { handleIsisFrame } from './isis.ts';

export function dispatchFrame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet, opts: { acceptAnyMac?: boolean } = {}): void {
  const node = sim.state.nodes[nodeId];
  if (!node) return;
  const eth = packet.layers[0];
  if (!eth) return;
  if (node.kind === 'switch') {
    const inner = packet.layers.find((l) => l.proto !== 'ethernet' && l.proto !== 'vlan');
    if (inner?.proto === 'bpdu') {
      // BPDUs terminate at the switch CPU rather than being flooded as user frames.
      handleBpduFrame(sim, nodeId, ifaceId, packet);
      return;
    }
    switchForward(sim, nodeId, ifaceId, packet, (pkt, n, i) => dispatchFrame(sim, n, i, pkt));
    return;
  }
  const ethFields = Object.fromEntries(eth.fields.map((f) => [f.id, f.value]));
  const dstMac = String(ethFields['eth.dst'] ?? '').toLowerCase();
  const myMac = sim.macOf(nodeId, ifaceId).toLowerCase();
  const isBroadcast = dstMac === 'ff:ff:ff:ff:ff:ff';
  const isMulticast = /^[0-9a-f]{2}/i.test(dstMac) && (parseInt(dstMac.slice(0, 2), 16) & 1) === 1;
  if (!opts.acceptAnyMac && !isBroadcast && !isMulticast && dstMac !== myMac) {
    sim.emit('net.drop', { node: nodeId, iface: ifaceId, packet: packet.id, data: { packetId: packet.id, reason: 'mac-not-for-us', dstMac } });
    return;
  }
  // identify inner protocol after optional VLAN tag
  const inner = packet.layers.find((l) => l.proto !== 'ethernet' && l.proto !== 'vlan');
  if (!inner) return;
  if (inner.proto === 'bpdu') {
    handleBpduFrame(sim, nodeId, ifaceId, packet);
    return;
  }
  if (inner.proto === 'lacp') {
    handleLacpFrame(sim, nodeId, ifaceId, packet);
    return;
  }
  if (inner.proto === 'isis') {
    handleIsisFrame(sim, nodeId, ifaceId, packet);
    return;
  }
  const etherType = effectiveEtherType(packet);
  if (inner.proto === 'arp' || etherType === 0x0806) {
    dispatchArpFrame(sim, nodeId, ifaceId, packet);
    return;
  }
  if (inner.proto === 'ipv4' || etherType === 0x0800) {
    handleIpv4Frame(sim, nodeId, ifaceId, packet);
    return;
  }
  if (inner.proto === 'ipv6' || etherType === 0x86dd) {
    handleIpv6Frame(sim, nodeId, ifaceId, packet);
    return;
  }
  sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'eth.unknown-ethertype', etherType } });
}
