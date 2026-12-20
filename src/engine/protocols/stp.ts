import type { Localized, Packet, Row } from '../types.ts';
import { buildPacket, layerFields, macToBytes, compareMac } from '../packet.ts';
import { stateMachines } from '../defs.ts';
import type { Sim } from '../sim.ts';
import { makeEthFrame } from './helpers.ts';
import { dispatchFrame } from './dispatch.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

interface BridgeInfo {
  nodeId: string;
  priority: number;
  mac: string;
  key: bigint;
  bridgeIdHex: string;
}

function bridgeInfo(sim: Sim, nodeId: string): BridgeInfo {
  const node = sim.node(nodeId);
  const priority = node.bridgePriority ?? Number(sim.param('stp.priority', 32768));
  const mac = sim.macOf(nodeId);
  const key = (BigInt(priority) << 48n) | BigInt('0x' + mac.replace(/:/g, ''));
  const bridgeIdHex = '0x' + key.toString(16).padStart(16, '0');
  return { nodeId, priority, mac, key, bridgeIdHex };
}

function switchNodes(sim: Sim): string[] {
  return Object.values(sim.state.nodes).filter((n) => n.kind === 'switch').map((n) => n.id);
}

function portIdOf(ifaceId: string): number {
  const m = /(\d+)$/.exec(ifaceId);
  return m ? Number(m[1]) : 1;
}

export function buildBpduPacket(sim: Sim, fromNode: string, ifaceId: string, root: BridgeInfo, rootPathCost: number, bridge: BridgeInfo, isRstp: boolean): Packet {
  const hello = Number(sim.param('stp.helloSeconds', 2));
  const maxAge = Number(sim.param('stp.maxAgeSeconds', 20));
  const fwdDelay = Number(sim.param('stp.forwardDelaySeconds', 15));
  const portId = (0x80 << 8) | portIdOf(ifaceId); // default port priority 128
  // RSTP flags: bit0 TC, bit1 Proposal, bits2-3 Role (11=Designated), bit4 Learning, bit5 Forwarding, bit6 Agreement, bit7 TCA
  const flags = isRstp ? 0x3e : 0x00; // Designated(0x0c) + Learning(0x10) + Forwarding(0x20) + Proposal(0x02)
  return makeEthFrame(sim, {
    dstMac: '01:80:c2:00:00:00',
    srcMac: bridge.mac,
    etherType: 0x0000,
    inner: [{
      defKey: 'bpdu',
      values: {
        'bpdu.protocolId': 0x0000,
        'bpdu.version': isRstp ? 0x02 : 0x00,
        'bpdu.type': 0x00,
        'bpdu.flags': flags,
        'bpdu.rootId': root.bridgeIdHex,
        'bpdu.rootPathCost': rootPathCost,
        'bpdu.bridgeId': bridge.bridgeIdHex,
        'bpdu.portId': portId,
        'bpdu.messageAge': 0,
        'bpdu.maxAge': maxAge * 256,
        'bpdu.helloTime': hello * 256,
        'bpdu.forwardDelay': fwdDelay * 256,
      },
    }],
  });
}

export function handleBpduFrame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const bpdu = packet.layers.find((l) => l.proto === 'bpdu');
  const eth = packet.layers[0];
  if (!bpdu) return;
  const f = layerFields(bpdu);
  const fromMac = String(layerFields(eth)['eth.src']);
  const row: Row = {
    id: `stp.bpdu:${nodeId}:${ifaceId}:${fromMac}`,
    cells: {
      from: fromMac,
      rootId: String(f['bpdu.rootId']),
      rootCost: String(f['bpdu.rootPathCost']),
      bridgeId: String(f['bpdu.bridgeId']),
      portId: String(f['bpdu.portId']),
      age: String(f['bpdu.messageAge']),
    },
    meta: { source: L('收到 BPDU', 'BPDU received'), rfc: 'IEEE 802.1D' },
  };
  const exists = sim.table(nodeId, 'stp.bpdu').rows.some((r) => r.id === row.id);
  if (exists) sim.updateTableRow(nodeId, 'stp.bpdu', row, L('刷新 BPDU 记录', 'Refresh BPDU record'), 'IEEE 802.1D');
  else sim.emitTable(nodeId, 'stp.bpdu', row, L('记录收到的 BPDU', 'Record received BPDU'), 'IEEE 802.1D');
  sim.emit('app.recv', {
    node: nodeId, iface: ifaceId, packet: packet.id,
    data: {
      action: 'stp.bpdu', rootId: f['bpdu.rootId'], rootCost: f['bpdu.rootPathCost'],
      bridgeId: f['bpdu.bridgeId'], portId: f['bpdu.portId'],
      messageAge: f['bpdu.messageAge'], maxAge: f['bpdu.maxAge'],
      helloTime: f['bpdu.helloTime'], forwardDelay: f['bpdu.forwardDelay'],
    },
  });
}

function setPortState(sim: Sim, nodeId: string, ifaceId: string, from: string, to: string, reason: Localized, machineSuffix = ''): void {
  if (from === to) return;
  sim.emit('proto.state', {
    node: nodeId,
    iface: ifaceId,
    data: {
      machine: `stp.port:${nodeId}:${ifaceId}${machineSuffix}`,
      proto: 'bpdu',
      states: stateMachines['stp.port'].states.map((s) => s.name),
      from, to, reason, rfc: 'IEEE 802.1D',
    },
  });
}

function upsertPortRow(sim: Sim, nodeId: string, ifaceId: string, cells: Record<string, string>, reason: Localized) {
  const id = `stp.port:${nodeId}:${ifaceId}`;
  const row: Row = { id, cells, meta: { source: L('STP 端口选举', 'STP port election'), rfc: 'IEEE 802.1D' } };
  const exists = sim.table(nodeId, 'stp.port').rows.some((r) => r.id === id);
  if (exists) sim.updateTableRow(nodeId, 'stp.port', row, reason, 'IEEE 802.1D');
  else sim.emitTable(nodeId, 'stp.port', row, reason, 'IEEE 802.1D');
}

interface PortResult {
  switchId: string;
  ifaceId: string;
  linkId: string;
  role: 'Root' | 'Designated' | 'Alternate' | 'Backup';
  costFromRoot: number;
  portCost: number;
}

function linkSwitchPorts(sim: Sim, linkId: string): Array<{ switchId: string; ifaceId: string; peerSwitch: string; peerIface: string }> {
  const link = sim.link(linkId);
  const a = sim.state.nodes[link.a.node];
  const b = sim.state.nodes[link.b.node];
  if (!a || !b || a.kind !== 'switch' || b.kind !== 'switch') return [];
  return [
    { switchId: a.id, ifaceId: link.a.iface, peerSwitch: b.id, peerIface: link.b.iface },
    { switchId: b.id, ifaceId: link.b.iface, peerSwitch: a.id, peerIface: link.a.iface },
  ];
}

export function runStpConverge(sim: Sim, opts: { failoverLink?: string } = {}): void {
  const switches = switchNodes(sim);
  if (switches.length === 0) return;
  const isRstp = sim.param('stp.rstp', true) !== false;
  const bridges = new Map(switches.map((id) => [id, bridgeInfo(sim, id)]));
  const sorted = [...bridges.values()].sort((a, b) => (a.priority - b.priority) || compareMac(a.mac, b.mac));
  // emit sequential root election decisions
  sorted.forEach((b, idx) => {
    sim.emit('proto.decision', {
      node: b.nodeId,
      data: {
        kind: idx === 0 ? 'stp.root-election' : 'stp.root-compare',
        candidate: b.nodeId,
        bridgeId: b.bridgeIdHex,
        priority: b.priority,
        mac: b.mac,
        winner: sorted[0].nodeId,
        eliminated: sorted.slice(idx + 1).map((x) => ({ id: x.nodeId, reason: L(`桥 ID ${x.bridgeIdHex} 更大`, `Bridge ID ${x.bridgeIdHex} is larger`) })),
        note: idx === 0
          ? L(`根桥选举：优先级最小者胜；优先级相同则 MAC 最小者胜 → ${b.nodeId}`, `Root election: lowest priority then lowest MAC wins → ${b.nodeId}`)
          : L(`比较 ${b.nodeId}：桥 ID ${b.bridgeIdHex} 不优于 ${sorted[0].nodeId}`, `Compare ${b.nodeId}: bridge ID ${b.bridgeIdHex} loses to ${sorted[0].nodeId}`),
        rfc: 'IEEE 802.1D',
      },
    });
  });
  const root = sorted[0];
  // Dijkstra from root over inter-switch links
  const dist = new Map<string, number>(switches.map((s) => [s, Infinity]));
  dist.set(root.nodeId, 0);
  const linkCost = (linkId: string) => {
    const link = sim.link(linkId);
    const side = link.a.node === root.nodeId ? link.a : link.b; void side;
    return link.cost ?? Number(sim.param('stp.defaultCost', 19));
  };
  const visited = new Set<string>();
  for (let iter = 0; iter < switches.length; iter++) {
    let u: string | undefined;
    let best = Infinity;
    for (const s of switches) {
      if (visited.has(s)) continue;
      const d = dist.get(s)!;
      if (d < best) { best = d; u = s; }
    }
    if (!u || best === Infinity) break;
    visited.add(u);
    for (const link of sim.linksOf(u)) {
      if (!link.up) continue;
      const ports = linkSwitchPorts(sim, link.id);
      const p = ports.find((x) => x.switchId === u);
      if (!p) continue;
      const nd = best + linkCost(link.id);
      if (nd < dist.get(p.peerSwitch)!) dist.set(p.peerSwitch, nd);
    }
  }
  // Determine port roles
  const results: PortResult[] = [];
  for (const link of Object.values(sim.state.links)) {
    if (!link.up) continue;
    const ports = linkSwitchPorts(sim, link.id);
    if (ports.length !== 2) continue;
    const [pa, pb] = ports;
    const da = dist.get(pa.switchId)!;
    const db = dist.get(pb.switchId)!;
    let designatedSide: typeof pa;
    if (da < db) designatedSide = pa;
    else if (db < da) designatedSide = pb;
    else {
      const ka = bridges.get(pa.switchId)!.key;
      const kb = bridges.get(pb.switchId)!.key;
      designatedSide = ka <= kb ? pa : pb;
    }
    const other = designatedSide === pa ? pb : pa;
    const cost = linkCost(link.id);
    // designated side
    results.push({ switchId: designatedSide.switchId, ifaceId: designatedSide.ifaceId, linkId: link.id, role: 'Designated', costFromRoot: dist.get(designatedSide.switchId)!, portCost: cost });
    // other side role: root port if its best path to root uses this link, otherwise alternate
    let isRootPort = false;
    if (other.switchId !== root.nodeId) {
      // root port = neighbor with minimal dist[neighbor] + linkCost; tie lowest neighbor bridge key
      let bestChoice: { linkId: string; ifaceId: string; neighbor: string; value: number; key: bigint } | undefined;
      for (const l of sim.linksOf(other.switchId)) {
        if (!l.up) continue;
        const lp = linkSwitchPorts(sim, l.id);
        const mine = lp.find((x) => x.switchId === other.switchId);
        if (!mine) continue;
        const neighborDist = dist.get(mine.peerSwitch)!;
        if (!Number.isFinite(neighborDist)) continue;
        const candidate = {
          linkId: l.id, ifaceId: mine.ifaceId, neighbor: mine.peerSwitch,
          value: neighborDist + linkCost(l.id),
          key: bridges.get(mine.peerSwitch)!.key,
        };
        if (!bestChoice || candidate.value < bestChoice.value || (candidate.value === bestChoice.value && (candidate.key < bestChoice.key || (candidate.key === bestChoice.key && candidate.ifaceId < bestChoice.ifaceId)))) {
          bestChoice = candidate;
        }
      }
      isRootPort = bestChoice?.linkId === link.id;
    }
    const role: PortResult['role'] = isRootPort ? 'Root' : 'Alternate';
    results.push({
      switchId: other.switchId, ifaceId: other.ifaceId, linkId: link.id,
      role, costFromRoot: dist.get(other.switchId)!, portCost: cost,
    });
  }
  // root bridge ports not on switch-switch links (to hosts) are designated
  for (const sw of switches) {
    for (const link of sim.linksOf(sw)) {
      if (!link.up) continue;
      if (linkSwitchPorts(sim, link.id).length > 0) continue;
      const side = link.a.node === sw ? link.a : link.b;
      const ifaceId = sim.iface(sw, side.iface)?.id ?? side.iface;
      results.push({ switchId: sw, ifaceId, linkId: link.id, role: 'Designated', costFromRoot: dist.get(sw) ?? 0, portCost: 0 });
    }
  }
  // Emit role decisions and update tables/states
  for (const r of results) {
    const bridge = bridges.get(r.switchId)!;
    const rootPortOnSwitch = results.find((x) => x.switchId === r.switchId && x.role === 'Root');
    const costCell = r.role === 'Root' || r.role === 'Alternate' ? String(r.costFromRoot) : String(dist.get(r.switchId) ?? 0);
    sim.emit('proto.decision', {
      node: r.switchId,
      iface: r.ifaceId,
      data: {
        kind: 'stp.port-role',
        port: r.ifaceId,
        role: r.role,
        rootBridge: root.nodeId,
        rootPathCost: costCell,
        note: L(`${r.switchId} ${r.ifaceId} 端口角色：${r.role}（到根开销 ${costCell}）`, `${r.switchId} ${r.ifaceId} port role: ${r.role} (cost to root ${costCell})`),
        rfc: 'IEEE 802.1D',
      },
    });
    const forwarding = r.role === 'Root' || r.role === 'Designated';
    upsertPortRow(sim, r.switchId, r.ifaceId, {
      port: r.ifaceId,
      role: r.role,
      state: forwarding ? 'Forwarding' : (isRstp ? 'Discarding' : 'Blocking'),
      cost: costCell,
      bridge: bridge.bridgeIdHex,
      root: root.bridgeIdHex,
    }, L(`端口角色：${r.role}`, `Port role: ${r.role}`));
    // state machine transitions
    if (forwarding) {
      if (isRstp) {
        sim.at(10, () => setPortState(sim, r.switchId, r.ifaceId, 'Disabled', 'Discarding', L('端口启用（RSTP）', 'Port enabled (RSTP)')));
        sim.at(20, () => setPortState(sim, r.switchId, r.ifaceId, 'Discarding', 'Learning', L('RSTP 提议/同意，开始学习 MAC', 'RSTP proposal/agreement; start learning MACs')));
        sim.at(30, () => setPortState(sim, r.switchId, r.ifaceId, 'Learning', 'Forwarding', L('RSTP 同步完成，开始转发', 'RSTP sync complete; start forwarding')));
      } else {
        sim.at(10, () => setPortState(sim, r.switchId, r.ifaceId, 'Disabled', 'Blocking', L('端口启用（802.1D 阻塞）', 'Port enabled (802.1D Blocking)')));
        sim.at(20, () => setPortState(sim, r.switchId, r.ifaceId, 'Blocking', 'Listening', L('成为根/指定端口，进入 Listening', 'Becomes root/designated; enter Listening')));
        const delay = Number(sim.param('stp.forwardDelaySeconds', 15)) * 1000;
        sim.timer(r.switchId, `Forward Delay ${r.ifaceId}`, delay, () => {
          setPortState(sim, r.switchId, r.ifaceId, 'Listening', 'Learning', L('Forward Delay 到期，进入 Learning', 'Forward Delay expired; enter Learning'));
          sim.timer(r.switchId, `Forward Delay ${r.ifaceId} (2)`, delay, () => {
            setPortState(sim, r.switchId, r.ifaceId, 'Learning', 'Forwarding', L('Forward Delay 再次到期，进入 Forwarding', 'Second Forward Delay expired; enter Forwarding'));
          });
        });
      }
    } else {
      sim.at(10, () => setPortState(sim, r.switchId, r.ifaceId, 'Disabled', isRstp ? 'Discarding' : 'Blocking', L(`角色 ${r.role}，阻塞/丢弃转发`, `Role ${r.role}; discard/block forwarding`)));
    }
    void rootPortOnSwitch;
  }
  // Root emits BPDUs on designated links
  const rootBridge = bridges.get(root.nodeId)!;
  for (const link of sim.linksOf(root.nodeId)) {
    if (!link.up) continue;
    const side = link.a.node === root.nodeId ? link.a : link.b;
    const iface = sim.iface(root.nodeId, side.iface);
    if (!iface) continue;
    sim.at(15, () => {
      const packet = buildBpduPacket(sim, root.nodeId, iface.id, rootBridge, 0, rootBridge, isRstp);
      sim.emit('app.send', { node: root.nodeId, iface: iface.id, packet: packet.id, data: { action: 'stp.bpdu', rootId: rootBridge.bridgeIdHex } });
      sim.transmit({
        packet, fromNode: root.nodeId, iface: iface.id,
        onArrive: (s, n, i) => dispatchFrame(s, n, i, packet),
      });
    });
  }
  // Hello timer start (2s per 802.1D)
  const helloMs = Number(sim.param('stp.helloSeconds', 2)) * 1000;
  sim.timer(root.nodeId, 'STP Hello', helloMs, () => { /* periodic ticks shown once */ });
  // If failover, add topology change note
  if (opts.failoverLink) {
    sim.emit('explain.marker', { data: { text: L(`链路 ${opts.failoverLink} 故障，重新选举并收敛`, `Link ${opts.failoverLink} failed; re-elect and reconverge`) } });
  }
  void isRstp;
}

export const stpActions = {
  'stp.converge'(sim: Sim, _args: any) {
    runStpConverge(sim);
  },
  'stp.failover'(sim: Sim, args: any) {
    const linkId = args.link ? String(args.link) : Object.values(sim.state.links).find((l) => !l.up)?.id ?? '';
    if (linkId && args.down !== false) {
      const link = sim.link(linkId);
      if (link.up) sim.changeLink(linkId, false, 'failover');
    }
    runStpConverge(sim, { failoverLink: linkId });
  },
  'stp.root-election'(sim: Sim, _args: any) {
    runStpConverge(sim);
  },
};
