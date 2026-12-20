import type { Localized, Packet, Row } from '../types.ts';
import { buildPacket, findField, layerFields, setField } from '../packet.ts';
import type { Sim } from '../sim.ts';
import { makeEthFrame } from './helpers.ts';
import { dispatchFrame } from './dispatch.ts';
import { learnMac } from './ethernet.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

function ipPortPayload(sim: Sim, srcMac: string, dstMac: string, srcIp: string, dstIp: string, vid?: number): Packet {
  return makeEthFrame(sim, {
    dstMac, srcMac,
    etherType: 0x0800,
    vlan: vid !== undefined ? { vid, pcp: 0, dei: 0 } : undefined,
    inner: [
      {
        defKey: 'ipv4',
        values: {
          'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.dscp': 0, 'ipv4.ecn': 0,
          'ipv4.totalLen': 20 + 8 + 4, 'ipv4.id': 1, 'ipv4.flags': 0, 'ipv4.fragOffset': 0,
          'ipv4.ttl': 64, 'ipv4.proto': 17, 'ipv4.src': srcIp, 'ipv4.dst': dstIp,
        },
      },
      { defKey: 'udp', values: { 'udp.srcPort': 50000, 'udp.dstPort': 9, 'udp.length': 12, 'udp.checksum': 0 } },
    ],
    payloadBytes: [0x41, 0x42, 0x43, 0x44],
  });
}

function sendOnIface(sim: Sim, fromNode: string, ifaceId: string | undefined, packet: Packet, onSwitchArrive?: (s: Sim, n: string, i: string) => void): void {
  const iface = sim.iface(fromNode, ifaceId)?.id ?? sim.node(fromNode).ifaces[0]?.id;
  if (!iface) return;
  sim.transmit({
    packet, fromNode, iface,
    onArrive: (s, n, i) => {
      if (onSwitchArrive && s.node(n).kind === 'switch') onSwitchArrive(s, n, i);
      else dispatchFrame(s, n, i, packet);
    },
  });
}

function taggedCopy(sim: Sim, packet: Packet, vid: number): Packet {
  const layers = packet.layers.map((l) => layerFields(l));
  const eth = { ...(layers[0] ?? {}) };
  const innerSpecs: any[] = [];
  let seenEth = false;
  for (let i = 1; i < packet.layers.length; i++) {
    const l = packet.layers[i];
    if (l.proto === 'vlan') continue;
    if (!seenEth && l.proto === 'ethernet') seenEth = true;
    innerSpecs.push({ defKey: l.defKey ?? l.proto, values: layers[i] });
  }
  const p = makeEthFrame(sim, {
    dstMac: String(eth['eth.dst']), srcMac: String(eth['eth.src']),
    etherType: Number(eth['eth.type']),
    vlan: { vid, pcp: 0, dei: 0 },
    inner: innerSpecs,
  });
  return p;
}

function unitagCopy(sim: Sim, packet: Packet): Packet {
  return makeEthFrame(sim, {
    dstMac: String(layerFields(packet.layers[0])['eth.dst']),
    srcMac: String(layerFields(packet.layers[0])['eth.src']),
    etherType: 0x0800,
    inner: packet.layers.filter((l) => l.proto === 'ipv4' || l.proto === 'udp').map((l) => ({ defKey: l.defKey ?? l.proto, values: layerFields(l), payloadBytes: l.proto === 'udp' ? [0x41, 0x42, 0x43, 0x44] : undefined })),
  });
}

export const vlanActions = {
  'vlan.access-tag'(sim: Sim, args: any) {
    const host = String(args.host ?? args.from);
    const sw = String(args.switch ?? args.to);
    const vid = Number(args.vid ?? 10);
    const srcMac = sim.macOf(host);
    const dstMac = String(args.dstMac ?? 'ff:ff:ff:ff:ff:ff');
    const srcIp = sim.ipOf(host) ?? '10.0.0.1';
    const dstIp = String(args.dstIp ?? '255.255.255.255');
    const untagged = ipPortPayload(sim, srcMac, dstMac, srcIp, dstIp);
    sim.emit('app.send', { node: host, iface: sim.iface(host)?.id, packet: untagged.id, data: { action: 'vlan.send-untagged' } });
    sendOnIface(sim, host, sim.iface(host)?.id, untagged, (s, swId, inIface) => {
      sim.emit('app.recv', { node: swId, iface: inIface, packet: untagged.id, data: { action: 'vlan.access-ingress', vid } });
      learnMac(sim, swId, srcMac, inIface, vid);
      sim.emit('proto.decision', {
        node: swId, iface: inIface,
        data: {
          kind: 'vlan.access-tag',
          vid, port: inIface,
          note: L(`Access 端口接收无标签帧 → 内部打上 VLAN ${vid} 标签（PVID=${vid}）`, `Access port receives untagged frame → add VLAN ${vid} tag internally (PVID=${vid})`),
          rfc: 'IEEE 802.1Q',
        },
      });
      // find trunk/egress port to another node
      const outLink = sim.linksOf(swId).find((l) => {
        const p = sim.peerOf(l, swId);
        return p.node !== host && sim.node(p.node).kind === 'switch';
      }) ?? sim.linksOf(swId).find((l) => sim.peerOf(l, swId).node !== host);
      if (!outLink) return;
      const outSide = outLink.a.node === swId ? outLink.a : outLink.b;
      const outIface = sim.iface(swId, outSide.iface);
      const tagged = taggedCopy(sim, untagged, vid);
      const mode = outIface?.vlan?.mode ?? 'trunk';
      const native = outIface?.vlan?.native;
      const allowed = outIface?.vlan?.allowed;
      if (mode === 'trunk' && allowed && allowed.length && !allowed.includes(vid) && native !== vid) {
        sim.emit('net.drop', { node: swId, iface: outIface.id, packet: tagged.id, data: { packetId: tagged.id, reason: 'vlan-not-allowed', vid } });
        return;
      }
      const egress = mode === 'trunk' && native === vid ? unitagCopy(sim, tagged) : tagged;
      sim.emit('proto.decision', {
        node: swId, iface: outIface?.id,
        data: {
          kind: 'vlan.egress',
          vid, port: outIface?.id, tagged: native !== vid,
          note: native === vid && mode === 'trunk'
            ? L(`Trunk native VLAN ${vid}：出端口剥离标签`, `Trunk native VLAN ${vid}: strip tag on egress`)
            : L(`Trunk 端口按 VLAN ${vid} 标签转发`, `Trunk port forwards with VLAN ${vid} tag`),
          rfc: 'IEEE 802.1Q',
        },
      });
      sim.transmit({ packet: egress, fromNode: swId, iface: outIface?.id, onArrive: (s, n, i) => dispatchFrame(s, n, i, egress) });
    });
  },
  'vlan.trunk'(sim: Sim, args: any) {
    const sw = String(args.switch ?? args.from);
    const vid = Number(args.vid ?? 10);
    const native = args.native !== undefined ? Number(args.native) : undefined;
    const allowed: number[] = args.allowed ? (args.allowed as number[]) : [10, 20];
    const nativeVid = native ?? Number(sim.param('vlan.native', 1));
    const allowedCheck = allowed.includes(vid) || vid === nativeVid;
    const link = sim.linksOf(sw).find((l) => sim.peerOf(l, sw).node === args.to) ?? sim.linksOf(sw)[0];
    const side = link ? (link.a.node === sw ? link.a : link.b) : undefined;
    const iface = side ? sim.iface(sw, side.iface) : undefined;
    const isNative = vid === nativeVid;
    const srcMac = String(args.srcMac ?? sim.macOf(sw));
    const dstMac = String(args.dstMac ?? 'ff:ff:ff:ff:ff:ff');
    const frame = ipPortPayload(sim, srcMac, dstMac, '10.0.0.1', '10.0.0.2', isNative ? undefined : vid);
    sim.emit('proto.decision', {
      node: sw, iface: iface?.id,
      data: {
        kind: 'vlan.trunk-check',
        vid, nativeVid, allowed, allowedCheck, tagged: !isNative,
        note: !allowedCheck
          ? L(`VID ${vid} 不在 trunk 允许列表 [${allowed.join(',')}] 且非 native VLAN ${nativeVid}，丢弃`, `VID ${vid} not in trunk allowed list [${allowed.join(',')}] and not native VLAN ${nativeVid}; drop`)
          : isNative
            ? L(`VID ${vid} 等于 native VLAN ${nativeVid}：不带标签透传`, `VID ${vid} equals native VLAN ${nativeVid}: transmit untagged`)
            : L(`VID ${vid} 在允许列表内：携带 802.1Q 标签透传`, `VID ${vid} allowed: transmit with 802.1Q tag`),
        rfc: 'IEEE 802.1Q',
      },
    });
    if (!allowedCheck) {
      sim.emit('net.drop', { node: sw, iface: iface?.id, packet: frame.id, data: { packetId: frame.id, reason: 'vlan-not-allowed', vid } });
      return;
    }
    if (link) sim.transmit({ packet: frame, fromNode: sw, iface: iface?.id, linkId: link.id, onArrive: (s, n, i) => dispatchFrame(s, n, i, frame) });
  },
  'vlan.isolate'(sim: Sim, args: any) {
    const sw = String(args.switch ?? args.from);
    const vid = Number(args.vid ?? 10);
    const srcMac = String(args.srcMac ?? sim.macOf(Object.keys(sim.state.nodes)[0]));
    const frame = ipPortPayload(sim, srcMac, 'ff:ff:ff:ff:ff:ff', '10.0.0.1', '10.0.0.255', vid);
    const ports = sim.linksOf(sw).filter((l) => l.up).map((l) => {
      const side = l.a.node === sw ? l.a : l.b;
      return { port: sim.iface(sw, side.iface)?.id ?? side.iface, linkId: l.id, vlan: sim.iface(sw, side.iface)?.vlan?.access };
    });
    const ingress = String(args.ingress ?? 'p1');
    const inVlan = ports.filter((p) => p.vlan === vid && p.port !== ingress).map((p) => p.port);
    const otherVlan = ports.filter((p) => p.vlan !== vid).map((p) => p.port);
    sim.emit('net.flood', {
      node: sw, packet: frame.id,
      data: { packetId: frame.id, reason: 'broadcast', scope: `VLAN ${vid}`, ports: inVlan, blockedPorts: otherVlan },
    });
    sim.emit('proto.decision', {
      node: sw,
      data: {
        kind: 'vlan.isolation',
        vid, floodPorts: inVlan, blockedPorts: otherVlan,
        note: L(`广播域隔离：VLAN ${vid} 的广播帧只从 VLAN ${vid} 成员端口 [${inVlan.join(', ')}] 泛洪，不进入 [${otherVlan.join(', ')}]`, `Broadcast domain isolation: VLAN ${vid} broadcast floods only to VLAN ${vid} member ports [${inVlan.join(', ')}], not [${otherVlan.join(', ')}]`),
        rfc: 'IEEE 802.1Q',
      },
    });
    for (const p of ports.filter((x) => x.vlan === vid)) {
      sim.transmit({ packet: taggedCopy(sim, frame, vid), fromNode: sw, iface: p.port, linkId: p.linkId, onArrive: (s, n, i) => dispatchFrame(s, n, i, frame) });
    }
  },
  'vlan.cross-switch'(sim: Sim, args: any) {
    const sw1 = String(args.sw1 ?? args.from);
    const sw2 = String(args.sw2 ?? args.to);
    const vid = Number(args.vid ?? 10);
    const srcHost = args.srcHost ? String(args.srcHost) : undefined;
    const dstHost = args.dstHost ? String(args.dstHost) : undefined;
    const srcMac = srcHost ? sim.macOf(srcHost) : String(args.srcMac ?? sim.macOf(sw1));
    const dstMac = dstHost ? sim.macOf(dstHost) : String(args.dstMac ?? 'ff:ff:ff:ff:ff:ff');
    const frame = ipPortPayload(sim, srcMac, dstMac, '10.0.0.1', '10.0.0.2', vid);
    const link = sim.linksOf(sw1).find((l) => sim.peerOf(l, sw1).node === sw2);
    if (!link) return;
    const side = link.a.node === sw1 ? link.a : link.b;
    const iface = sim.iface(sw1, side.iface);
    sim.emit('app.send', { node: srcHost ?? sw1, iface: iface?.id, packet: frame.id, data: { action: 'vlan.cross-switch', vid } });
    learnMac(sim, sw1, srcMac, iface?.id ?? side.iface, vid);
    sim.transmit({
      packet: frame, fromNode: sw1, iface: iface?.id, linkId: link.id,
      onArrive: (s, n, i) => {
        sim.emit('app.recv', { node: n, iface: i, packet: frame.id, data: { action: 'vlan.trunk-recv', vid } });
        learnMac(sim, n, srcMac, i, vid);
        // forward out access port toward dst host
        const outLink = sim.linksOf(n).find((l) => sim.peerOf(l, n).node === dstHost) ?? sim.linksOf(n).find((l) => {
          const p = sim.peerOf(l, n).node;
          return p !== sw1 && sim.node(p).kind !== 'switch';
        });
        if (!outLink) return;
        const os = outLink.a.node === n ? outLink.a : outLink.b;
        const outIf = sim.iface(n, os.iface);
        const untagged = makeEthFrame(sim, {
          dstMac, srcMac, etherType: 0x0800,
          inner: frame.layers.filter((l) => l.proto === 'ipv4' || l.proto === 'udp').map((l) => ({ defKey: l.defKey ?? l.proto, values: layerFields(l), payloadBytes: l.proto === 'udp' ? [0x41, 0x42, 0x43, 0x44] : undefined })),
        });
        sim.emit('proto.decision', {
          node: n, iface: outIf?.id,
          data: { kind: 'vlan.access-egress', vid, port: outIf?.id, note: L(`Access 端口 VLAN ${vid}：剥离 802.1Q 标签后交给主机`, `Access port VLAN ${vid}: strip 802.1Q tag and deliver to host`), rfc: 'IEEE 802.1Q' },
        });
        sim.transmit({ packet: untagged, fromNode: n, iface: outIf?.id, linkId: outLink.id, onArrive: (s, nn, ii) => dispatchFrame(s, nn, ii, untagged) });
      },
    });
  },
};
