import type { Layer, Packet, ProtoId } from '../types.ts';
import { buildPacket, findLayer, findField, layerFields, setField } from '../packet.ts';
import type { Sim } from '../sim.ts';

export function ethFields(packet: Packet): Record<string, string | number> {
  const eth = packet.layers.find((l) => l.proto === 'ethernet');
  return eth ? layerFields(eth) : {};
}

export function effectiveEtherType(packet: Packet): number {
  const eth = packet.layers[0];
  if (!eth) return 0;
  const typeVal = Number(findField(packet, 'eth.type')?.field.value ?? 0);
  if (typeVal !== 0x8100) return typeVal;
  const next = packet.layers.find((l) => l.proto === 'vlan');
  const after = next ? packet.layers[packet.layers.indexOf(next) + 1] : undefined;
  if (!after) return typeVal;
  switch (after.proto) {
    case 'arp': return 0x0806;
    case 'ipv4': return 0x0800;
    case 'ipv6': return 0x86dd;
    case 'vxlan': return 0x0800;
    default: return 0;
  }
}

export function makeEthFrame(
  sim: Sim,
  opts: {
    id?: string;
    dstMac: string;
    srcMac: string;
    inner: Array<{ defKey: string; proto?: ProtoId; values?: Record<string, number | string>; payloadBytes?: number[]; computed?: Record<string, number | string> }>;
    etherType: number;
    vlan?: { pcp?: number; dei?: number; vid: number };
    payloadBytes?: number[];
  },
): Packet {
  const id = opts.id ?? sim.packetId('p');
  const specs: any[] = [
    { defKey: 'ethernet', values: { 'eth.dst': opts.dstMac, 'eth.src': opts.srcMac, 'eth.type': opts.vlan ? 0x8100 : opts.etherType } },
  ];
  if (opts.vlan) {
    specs.push({ defKey: 'vlan', values: { 'vlan.tpid': 0x8100, 'vlan.pcp': opts.vlan.pcp ?? 0, 'vlan.dei': opts.vlan.dei ?? 0, 'vlan.vid': opts.vlan.vid } });
  }
  specs.push(...opts.inner);
  return buildPacket(id, specs);
}

export function findUdp(packet: Packet): Layer | undefined {
  return findLayer(packet, 'udp');
}

export function findVxlanVni(packet: Packet): number | undefined {
  const f = findField(packet, 'vxlan.vni');
  return f ? Number(f.field.value) : undefined;
}

export function payloadBytesForText(text: string): number[] {
  return Array.from(text).map((c) => c.charCodeAt(0) & 0xff);
}

export { buildPacket, findLayer, findField, layerFields, setField };
