import type { Localized, Packet, Row } from '../types.ts';
import { layerFields } from '../packet.ts';
import type { Sim } from '../sim.ts';
import { makeEthFrame } from './helpers.ts';
import { dispatchFrame } from './dispatch.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

const LACP_STATES = ['Detached', 'Negotiating', 'Attached', 'Forwarding'];

export function buildLacpPacket(sim: Sim, nodeId: string, ifaceId: string, partnerNode: string, partnerIface: string, synchronized: boolean, active: boolean): Packet {
  const mac = sim.macOf(nodeId, ifaceId);
  const partnerMac = sim.macOf(partnerNode, partnerIface);
  const key = 1;
  const portNum = Number(/(\d+)$/.exec(ifaceId)?.[1] ?? 1);
  const partnerPortNum = Number(/(\d+)$/.exec(partnerIface)?.[1] ?? 1);
  const stateBits = (active ? 0x01 : 0x00) | (synchronized ? 0x04 | 0x08 | 0x10 | 0x20 : 0x00);
  return makeEthFrame(sim, {
    dstMac: '01:80:c2:00:00:02',
    srcMac: mac,
    etherType: 0x8809,
    inner: [{
      defKey: 'lacp',
      values: {
        'lacp.subtype': 0x01,
        'lacp.version': 0x01,
        'lacp.actorType': 1, 'lacp.actorLen': 20,
        'lacp.actorSysPrio': 32768, 'lacp.actorSysMac': mac, 'lacp.actorKey': key,
        'lacp.actorPortPrio': 32768, 'lacp.actorPort': portNum, 'lacp.actorState': stateBits,
        'lacp.actorReserved': 0,
        'lacp.partnerType': 2, 'lacp.partnerLen': 20,
        'lacp.partnerSysPrio': 32768, 'lacp.partnerSysMac': partnerMac, 'lacp.partnerKey': key,
        'lacp.partnerPortPrio': 32768, 'lacp.partnerPort': partnerPortNum, 'lacp.partnerState': stateBits,
        'lacp.partnerReserved': 0,
        'lacp.collectorType': 3, 'lacp.collectorLen': 16,
        'lacp.maxDelay': 0, 'lacp.collectorReserved': 0,
        'lacp.terminatorType': 0, 'lacp.terminatorLen': 0,
      },
    }],
  });
}

export function handleLacpFrame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const lacp = packet.layers.find((l) => l.proto === 'lacp');
  if (!lacp) return;
  const f = layerFields(lacp);
  const row: Row = {
    id: `lacp.port:${nodeId}:${ifaceId}`,
    cells: {
      port: ifaceId,
      partner: String(f['lacp.actorSysMac']),
      mode: (Number(f['lacp.actorState']) & 0x01) ? 'active' : 'passive',
      state: (Number(f['lacp.actorState']) & 0x08) ? 'synchronized' : 'negotiating',
      key: String(f['lacp.actorKey']),
    },
    meta: { source: L('收到 LACPDU', 'LACPDU received'), rfc: 'IEEE 802.1AX' },
  };
  const exists = sim.table(nodeId, 'lacp.port').rows.some((r) => r.id === row.id);
  if (exists) sim.updateTableRow(nodeId, 'lacp.port', row, L('更新 LACPDU 邻居信息', 'Update LACPDU partner info'), 'IEEE 802.1AX');
  else sim.emitTable(nodeId, 'lacp.port', row, L('记录 LACPDU', 'Record LACPDU'), 'IEEE 802.1AX');
  sim.emit('app.recv', {
    node: nodeId, iface: ifaceId, packet: packet.id,
    data: { action: 'lacp.recv', subtype: f['lacp.subtype'], version: f['lacp.version'], actorState: f['lacp.actorState'] },
  });
}

function emitLacpState(sim: Sim, nodeId: string, ifaceId: string, from: string, to: string, zh: string, en: string) {
  sim.emit('proto.state', {
    node: nodeId, iface: ifaceId,
    data: {
      machine: `lacp.port:${nodeId}:${ifaceId}`,
      proto: 'lacp',
      states: LACP_STATES,
      from, to,
      reason: L(zh, en),
      rfc: 'IEEE 802.1AX',
    },
  });
}

function upsertLacpRow(sim: Sim, nodeId: string, ifaceId: string, partnerNode: string, partnerIface: string, mode: string, state: string) {
  const id = `lacp.port:${nodeId}:${ifaceId}`;
  const row: Row = {
    id,
    cells: { port: ifaceId, partner: `${partnerNode}/${partnerIface}`, mode, state, key: '1' },
    meta: { source: L('LACP 协商', 'LACP negotiation'), rfc: 'IEEE 802.1AX' },
  };
  const exists = sim.table(nodeId, 'lacp.port').rows.some((r) => r.id === id);
  if (exists) sim.updateTableRow(nodeId, 'lacp.port', row, L(`LACP 状态：${state}`, `LACP state: ${state}`), 'IEEE 802.1AX');
  else sim.emitTable(nodeId, 'lacp.port', row, L(`LACP 状态：${state}`, `LACP state: ${state}`), 'IEEE 802.1AX');
}

function negotiateLink(sim: Sim, aNode: string, aIface: string, bNode: string, bIface: string, activeA = true, activeB = true) {
  // IEEE 802.1AX: a passive port never initiates LACPDUs; if both ends are passive no LACPDUs are
  // exchanged and the link cannot join an aggregate / enter collecting-distributing forwarding.
  if (!activeA && !activeB) {
    upsertLacpRow(sim, aNode, aIface, bNode, bIface, 'passive', 'Detached');
    upsertLacpRow(sim, bNode, bIface, aNode, aIface, 'passive', 'Detached');
    sim.emit('proto.decision', {
      node: aNode,
      data: {
        kind: 'lacp.negotiate',
        mode: 'passive',
        negotiated: false,
        note: L('两端均为被动模式：没有人主动发送 LACPDU，协商不启动，链路不会加入聚合组', 'Both ends passive: nobody sends LACPDUs, negotiation does not start and the link is not aggregated'),
        rfc: 'IEEE 802.1AX',
      },
    });
    return;
  }
  upsertLacpRow(sim, aNode, aIface, bNode, bIface, activeA ? 'active' : 'passive', 'Negotiating');
  upsertLacpRow(sim, bNode, bIface, aNode, aIface, activeB ? 'active' : 'passive', 'Negotiating');
  sim.emit('proto.decision', {
    node: aNode,
    data: {
      kind: 'lacp.negotiate',
      mode: activeA ? 'active' : 'passive',
      note: L(
        `LACP 协商：${activeA ? '主动' : '被动'}端/对端 ${activeB ? '主动' : '被动'}；至少一端为主动模式才能发起 LACPDU 协商`,
        `LACP negotiation: local ${activeA ? 'active' : 'passive'} / peer ${activeB ? 'active' : 'passive'}; at least one side must be active to initiate`,
      ),
      rfc: 'IEEE 802.1AX',
    },
  });
  emitLacpState(sim, aNode, aIface, 'Detached', 'Negotiating', activeA ? '发送 LACPDU，协商聚合' : '收到 LACPDU，响应协商', activeA ? 'Send LACPDU; negotiate aggregation' : 'LACPDU received; respond and negotiate');
  emitLacpState(sim, bNode, bIface, 'Detached', 'Negotiating', activeB ? '发送 LACPDU，协商聚合' : '收到 LACPDU，响应协商', activeB ? 'Send LACPDU; negotiate aggregation' : 'LACPDU received; respond and negotiate');
  sim.at(10, () => {
    if (!activeA) return;
    const packetA = buildLacpPacket(sim, aNode, aIface, bNode, bIface, false, activeA);
    sim.emit('app.send', { node: aNode, iface: aIface, packet: packetA.id, data: { action: 'lacp.send', mode: 'active' } });
    sim.transmit({ packet: packetA, fromNode: aNode, iface: aIface, onArrive: (s, n, i) => dispatchFrame(s, n, i, packetA) });
  });
  sim.at(activeB ? 20 : 30, () => {
    // Active side transmits proactively; a passive side only responds after receiving an active LACPDU.
    const packetB = buildLacpPacket(sim, bNode, bIface, aNode, aIface, false, activeB);
    sim.emit('app.send', { node: bNode, iface: bIface, packet: packetB.id, data: { action: 'lacp.send', mode: activeB ? 'active' : 'passive' } });
    sim.transmit({ packet: packetB, fromNode: bNode, iface: bIface, onArrive: (s, n, i) => dispatchFrame(s, n, i, packetB) });
  });
  sim.at(60, () => {
    emitLacpState(sim, aNode, aIface, 'Negotiating', 'Attached', 'Actor/Partner 信息一致，聚合选中', 'Actor/Partner match; aggregation selected');
    emitLacpState(sim, bNode, bIface, 'Negotiating', 'Attached', 'Actor/Partner 信息一致，聚合选中', 'Actor/Partner match; aggregation selected');
    upsertLacpRow(sim, aNode, aIface, bNode, bIface, activeA ? 'active' : 'passive', 'Attached');
    upsertLacpRow(sim, bNode, bIface, aNode, aIface, activeB ? 'active' : 'passive', 'Attached');
  });
  sim.at(80, () => {
    emitLacpState(sim, aNode, aIface, 'Attached', 'Forwarding', '同步完成，Collecting/Distributing 置位，开始转发', 'Sync complete; Collecting/Distributing set; forwarding');
    emitLacpState(sim, bNode, bIface, 'Attached', 'Forwarding', '同步完成，Collecting/Distributing 置位，开始转发', 'Sync complete; Collecting/Distributing set; forwarding');
    upsertLacpRow(sim, aNode, aIface, bNode, bIface, activeA ? 'active' : 'passive', 'Forwarding');
    upsertLacpRow(sim, bNode, bIface, aNode, aIface, activeB ? 'active' : 'passive', 'Forwarding');
    const doneA = buildLacpPacket(sim, aNode, aIface, bNode, bIface, true, activeA);
    sim.emit('app.send', { node: aNode, iface: aIface, packet: doneA.id, data: { action: 'lacp.send', synchronized: true } });
    sim.transmit({ packet: doneA, fromNode: aNode, iface: aIface, onArrive: (s, n, i) => dispatchFrame(s, n, i, doneA) });
  });
}

function linkSides(sim: Sim, linkId: string) {
  const link = sim.link(linkId);
  return [
    { node: link.a.node, iface: sim.iface(link.a.node, link.a.iface)?.id ?? link.a.iface },
    { node: link.b.node, iface: sim.iface(link.b.node, link.b.iface)?.id ?? link.b.iface },
  ] as const;
}

export const lacpActions = {
  'lacp.negotiate'(sim: Sim, args: any) {
    const links = args.link ? [sim.link(String(args.link))] : Object.values(sim.state.links).filter((l) => {
      const a = sim.state.nodes[l.a.node], b = sim.state.nodes[l.b.node];
      return a?.kind === 'switch' && b?.kind === 'switch';
    });
    if (links.length === 0) return;
    const mode = args.mode !== undefined ? String(args.mode) : String(sim.param('lacp.mode', 'active'));
    const active = args.active !== undefined ? args.active !== false : mode !== 'passive';
    const activeB = args.activeBoth !== undefined ? args.activeBoth !== false : mode !== 'passive';
    let i = 0;
    for (const link of links) {
      const [a, b] = linkSides(sim, link.id);
      sim.at(i * 80, () => negotiateLink(sim, a.node, a.iface, b.node, b.iface, active, activeB));
      i++;
    }
  },
  'lacp.member'(sim: Sim, args: any) {
    const linkId = String(args.link);
    const up = args.up !== false;
    const link = sim.link(linkId);
    if (link.up !== up) sim.changeLink(linkId, up, up ? 'lacp-member-restore' : 'lacp-member-remove');
    const [a, b] = linkSides(sim, linkId);
    const modeOf = (node: string, iface: string) => {
      const row = sim.state.nodes[node]?.tables['lacp.port']?.rows.find((r) => r.id === `lacp.port:${node}:${iface}`);
      return row?.cells.mode ?? 'active';
    };
    upsertLacpRow(sim, a.node, a.iface, b.node, b.iface, modeOf(a.node, a.iface), up ? 'Forwarding' : 'Detached');
    upsertLacpRow(sim, b.node, b.iface, a.node, a.iface, modeOf(b.node, b.iface), up ? 'Forwarding' : 'Detached');
    sim.emit('explain.marker', {
      node: a.node,
      data: { text: L(`聚合成员链路 ${linkId} ${up ? '加入' : '退出'}，剩余活动成员继续负载分担`, `Aggregate member link ${linkId} ${up ? 'added' : 'removed'}; remaining members share load`) },
    });
  },
  'lacp.hash'(sim: Sim, args: any) {
    const members = (args.links as string[] | undefined) ?? Object.values(sim.state.links).filter((l) => l.up).map((l) => l.id);
    const srcMac = String(args.srcMac ?? '00:11:22:33:44:55');
    const dstMac = String(args.dstMac ?? '66:77:88:99:aa:bb');
    const key = `${srcMac}|${dstMac}`;
    let h = 0;
    for (const c of key) h = (h * 33 + c.charCodeAt(0)) >>> 0;
    const chosen = members[h % Math.max(1, members.length)];
    sim.emit('proto.decision', {
      node: Object.keys(sim.state.nodes)[0],
      data: {
        kind: 'lacp.hash',
        members,
        hash: h,
        chosen,
        note: L(`按源/目的 MAC 哈希选择成员 ${chosen}（负载分担算法由实现决定，非 IEEE 802.1AX 规定）`, `Hash src/dst MAC selects member ${chosen} (load-sharing algorithm is implementation-defined; not mandated by IEEE 802.1AX)`),
        rfc: 'IEEE 802.1AX',
      },
    });
  },
};
