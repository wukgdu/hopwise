import type { Localized, Packet, Row } from '../types.ts';
import { findLayer, layerFields, checksum16, serializeFields, ipToInt, networkAddress as netAddr, maskToPrefix } from '../packet.ts';
import { stateMachines } from '../defs.ts';
import type { Sim } from '../sim.ts';
import { makeEthFrame } from './helpers.ts';
import { resolveArp } from './arp.ts';
import { dispatchFrame } from './dispatch.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

function routerIdOf(sim: Sim, nodeId: string): string {
  return sim.node(nodeId).routerId ?? sim.iface(nodeId)?.ip ?? '0.0.0.0';
}

function routerNodes(sim: Sim): string[] {
  return Object.values(sim.state.nodes).filter((n) => n.kind === 'router').map((n) => n.id);
}

function neighborRowId(nodeId: string, routerId: string): string {
  return `ospf.neighbor:${nodeId}:${routerId}`;
}

function upsertNeighbor(sim: Sim, nodeId: string, routerId: string, cells: Record<string, string>, reason: Localized) {
  const row: Row = { id: neighborRowId(nodeId, routerId), cells, meta: { source: L('OSPF Hello', 'OSPF Hello'), rfc: 'RFC 2328 §10' } };
  const exists = sim.table(nodeId, 'ospf.neighbor').rows.some((r) => r.id === row.id);
  if (exists) sim.updateTableRow(nodeId, 'ospf.neighbor', row, reason, 'RFC 2328 §10');
  else sim.emitTable(nodeId, 'ospf.neighbor', row, reason, 'RFC 2328 §10');
}

function emitOspfState(sim: Sim, nodeId: string, machine: string, from: string, to: string, zh: string, en: string) {
  if (from === to) return;
  sim.emit('proto.state', {
    node: nodeId,
    data: {
      machine,
      proto: 'ospf',
      states: stateMachines['ospf.neighbor'].states.map((s) => s.name),
      from, to,
      reason: L(zh, en),
      rfc: 'RFC 2328 §10.3',
    },
  });
}

function routerIdsPayload(raw: unknown): number[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const out: number[] = [];
  for (const part of raw.split(',')) {
    const id = part.trim();
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(id)) continue;
    try {
      const n = ipToInt(id) >>> 0;
      out.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
    } catch { /* ignore malformed Router ID */ }
  }
  return out;
}

function sendOspfPacket(sim: Sim, fromNode: string, toNode: string, defKey: string, values: Record<string, number | string>, payloadBytes: number[] = []): void {
  const link = sim.linksOf(fromNode).find((l) => sim.peerOf(l, fromNode).node === toNode && l.up);
  if (!link) return;
  const side = link.a.node === fromNode ? link.a : link.b;
  const iface = sim.iface(fromNode, side.iface);
  if (!iface?.ip) return;
  const peer = sim.peerOf(link, fromNode);
  const peerIface = sim.iface(peer.node, peer.iface);
  if (!peerIface?.ip) return;
  const vals: Record<string, number | string> = {
    'ospf.version': 2,
    ...values,
    'ospf.routerId': routerIdOf(sim, fromNode),
    'ospf.areaId': sim.node(fromNode).ifaces.find((i) => i.ospf)?.ospf?.area ?? '0.0.0.0',
  };
  let payload = [...payloadBytes];
  // RFC 2328 §A.3.2: Hello carries a variable-length list of neighbor Router IDs (4 bytes each).
  if (defKey === 'ospf.hello') {
    const neighborBytes = routerIdsPayload(vals['ospf.hello.neighbors']);
    if (neighborBytes.length) payload = [...payload, ...neighborBytes];
  }
  const packetValues: Record<string, number | string> = {};
  for (const [k, v] of Object.entries(vals)) if (!k.startsWith('_')) packetValues[k] = v;
  // Derive Packet Length and checksum from the actually serialized OSPF header + payload.
  packetValues['ospf.packetLen'] = 0;
  packetValues['ospf.checksum'] = 0;
  const headerLen = serializeFields(defKey, packetValues).length;
  packetValues['ospf.packetLen'] = headerLen + payload.length;
  const headerWithLen = serializeFields(defKey, packetValues);
  packetValues['ospf.checksum'] = checksum16([...headerWithLen, ...payload]);
  const packetLen = Number(packetValues['ospf.packetLen']);
  const p = makeEthFrame(sim, {
    dstMac: peerIface.mac ?? sim.macOf(peer.node, peerIface.id),
    srcMac: iface.mac ?? sim.macOf(fromNode, iface.id),
    etherType: 0x0800,
    inner: [
      {
        defKey: 'ipv4',
        values: {
          'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.dscp': 0, 'ipv4.ecn': 0,
          'ipv4.totalLen': 20 + packetLen,
          'ipv4.id': 1 + (sim.now & 0xff),
          'ipv4.flags': 0, 'ipv4.fragOffset': 0,
          'ipv4.ttl': 1, 'ipv4.proto': 89,
          'ipv4.src': iface.ip, 'ipv4.dst': peerIface.ip,
        },
      },
      { defKey, values: packetValues, ...(payload.length ? { payloadBytes: payload } : {}) },
    ],
  });
  sim.transmit({
    packet: p, fromNode, iface: iface.id,
    onArrive: (s, n, i) => dispatchFrame(s, n, i, p),
  });
}

export function handleOspfFrame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const ospf = packet.layers.find((l) => l.proto === 'ospf');
  const ip = findLayer(packet, 'ipv4', 0);
  if (!ospf || !ip) return;
  const f = layerFields(ospf);
  const type = Number(f['ospf.type']);
  const neighborId = String(f['ospf.routerId']);
  sim.emit('app.recv', {
    node: nodeId, iface: ifaceId, packet: packet.id,
    data: { action: 'ospf.recv', type, neighbor: neighborId, area: f['ospf.areaId'] },
  });
  if (type === 1) {
    const priority = Number(f['ospf.hello.priority'] ?? 1);
    const dr = String(f['ospf.hello.dr'] ?? '0.0.0.0');
    const bdr = String(f['ospf.hello.bdr'] ?? '0.0.0.0');
    const existing = sim.table(nodeId, 'ospf.neighbor').rows.find((r) => r.id === neighborRowId(nodeId, neighborId));
    upsertNeighbor(sim, nodeId, neighborId, {
      routerId: neighborId,
      iface: ifaceId,
      priority: String(priority),
      state: existing?.cells.state ?? 'Init',
      dr, bdr,
    }, L(`收到 ${neighborId} 的 Hello`, `Hello received from ${neighborId}`));
  } else if (type === 4) {
    // LSU: install LSA rows carried in data? generic handler records receipt
    sim.emit('explain.marker', { node: nodeId, data: { text: L(`收到来自 ${neighborId} 的 LSU`, `LSU received from ${neighborId}`) } });
  }
  void ip;
}

interface Adjacency {
  a: string; b: string; aIface: string; bIface: string; machineA: string; machineB: string;
}

function routerAdjacencies(sim: Sim): Adjacency[] {
  const out: Adjacency[] = [];
  const seen = new Set<string>();
  for (const link of Object.values(sim.state.links)) {
    if (!link.up) continue;
    const na = sim.state.nodes[link.a.node];
    const nb = sim.state.nodes[link.b.node];
    if (na?.kind !== 'router' || nb?.kind !== 'router') continue;
    const key = [link.a.node, link.b.node].sort().join('-');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      a: na.id, b: nb.id,
      aIface: sim.iface(na.id, link.a.iface)?.id ?? link.a.iface,
      bIface: sim.iface(nb.id, link.b.iface)?.id ?? link.b.iface,
      machineA: `ospf.neighbor:${na.id}:${routerIdOf(sim, nb.id)}`,
      machineB: `ospf.neighbor:${nb.id}:${routerIdOf(sim, na.id)}`,
    });
  }
  return out;
}

function helloValues(sim: Sim, nodeId: string, ifaceId: string, dr = '0.0.0.0', bdr = '0.0.0.0', neighbors: string[] = []): Record<string, number | string> {
  const iface = sim.iface(nodeId, ifaceId);
  const hello = iface?.ospf?.hello ?? Number(sim.param('ospf.helloSeconds', 10));
  const dead = iface?.ospf?.dead ?? Number(sim.param('ospf.deadSeconds', 40));
  const priority = iface?.ospf?.priority ?? Number(sim.param('ospf.priority', 1));
  return {
    'ospf.type': 1,
    'ospf.hello.netmask': iface?.mask ?? '255.255.255.0',
    'ospf.hello.helloInterval': hello,
    'ospf.hello.options': 0x02,
    'ospf.hello.priority': priority,
    'ospf.hello.deadInterval': dead,
    'ospf.hello.dr': dr,
    'ospf.hello.bdr': bdr,
    'ospf.hello.neighbors': neighbors.join(','),
  };
}

function establishAdjacency(sim: Sim, adj: Adjacency): void {
  const idA = routerIdOf(sim, adj.a);
  const idB = routerIdOf(sim, adj.b);
  const prioA = sim.iface(adj.a, adj.aIface)?.ospf?.priority ?? Number(sim.param('ospf.priority', 1));
  const prioB = sim.iface(adj.b, adj.bIface)?.ospf?.priority ?? Number(sim.param('ospf.priority', 1));
  const helloA = sim.iface(adj.a, adj.aIface)?.ospf?.hello ?? Number(sim.param('ospf.helloSeconds', 10));
  const deadA = sim.iface(adj.a, adj.aIface)?.ospf?.dead ?? Number(sim.param('ospf.deadSeconds', 40));
  // initial rows Down
  upsertNeighbor(sim, adj.a, idB, { routerId: idB, iface: adj.aIface, priority: String(prioB), state: 'Down', dr: '0.0.0.0', bdr: '0.0.0.0' }, L('初始化邻居表', 'Initialise neighbor table'));
  upsertNeighbor(sim, adj.b, idA, { routerId: idA, iface: adj.bIface, priority: String(prioA), state: 'Down', dr: '0.0.0.0', bdr: '0.0.0.0' }, L('初始化邻居表', 'Initialise neighbor table'));
  sim.timer(adj.a, 'OSPF Hello', helloA * 1000, () => { /* periodic hello indicator */ }, adj.aIface);
  sim.timer(adj.a, 'OSPF Dead', deadA * 1000, () => { /* dead interval */ }, adj.aIface);

  const steps: Array<{ delay: number; from: string; to: string; zh: string; en: string; action: () => void }> = [
    {
      delay: 0, from: 'Down', to: 'Init', zh: '收到邻居 Hello（尚未看到自己）', en: 'Hello received (self not yet listed)',
      action: () => {
        sendOspfPacket(sim, adj.a, adj.b, 'ospf.hello', helloValues(sim, adj.a, adj.aIface));
        sendOspfPacket(sim, adj.b, adj.a, 'ospf.hello', helloValues(sim, adj.b, adj.bIface));
      },
    },
    {
      delay: 10, from: 'Init', to: '2-Way', zh: 'Hello 邻居列表中出现自己，确认双向通信', en: 'Self seen in Hello neighbor list; bidirectional confirmed',
      action: () => {
        sendOspfPacket(sim, adj.a, adj.b, 'ospf.hello', helloValues(sim, adj.a, adj.aIface, '0.0.0.0', '0.0.0.0', [idB]));
        sendOspfPacket(sim, adj.b, adj.a, 'ospf.hello', helloValues(sim, adj.b, adj.bIface, '0.0.0.0', '0.0.0.0', [idA]));
        for (const [n, id] of [[adj.a, idB], [adj.b, idA]] as const) {
          upsertNeighbor(sim, n, id, { routerId: id, iface: n === adj.a ? adj.aIface : adj.bIface, priority: String(n === adj.a ? prioB : prioA), state: '2-Way', dr: '0.0.0.0', bdr: '0.0.0.0' }, L('进入 2-Way', 'Enter 2-Way'));
        }
      },
    },
    {
      delay: 20, from: '2-Way', to: 'ExStart', zh: '开始主从协商（发送空 DBD，I/M/MS=1）', en: 'Start master/slave negotiation (empty DBD, I/M/MS=1)',
      action: () => {
        const masterIsA = ipToInt(idA) > ipToInt(idB);
        const dbd = (ddSeq: number, flags: number) => ({
          'ospf.type': 2,
          'ospf.dbd.flags': flags, 'ospf.dbd.seq': ddSeq, 'ospf.dbd.lsas': '',
        });
        sendOspfPacket(sim, adj.a, adj.b, 'ospf.dbd', dbd(1000, 0x07));
        sendOspfPacket(sim, adj.b, adj.a, 'ospf.dbd', dbd(500, 0x07));
        sim.emit('proto.decision', {
          node: adj.a,
          data: {
            kind: 'ospf.master-slave',
            routerA: idA, routerB: idB, master: masterIsA ? idA : idB,
            note: L(`主从协商：Router ID 较大者 ${masterIsA ? idA : idB} 成为 Master`, `Master/slave: higher Router ID ${masterIsA ? idA : idB} becomes Master`),
            rfc: 'RFC 2328 §10.3',
          },
        });
      },
    },
    {
      delay: 30, from: 'ExStart', to: 'Exchange', zh: '交换 Database Description 报文（LSA 首部摘要）', en: 'Exchange Database Description packets (LSA header summaries)',
      action: () => {
        const lsdbA = sim.table(adj.a, 'ospf.lsdb');
        const lsdbB = sim.table(adj.b, 'ospf.lsdb');
        const dbd = (seq: number, summary: string) => ({
          'ospf.type': 2,
          'ospf.dbd.flags': 0x03, 'ospf.dbd.seq': seq, 'ospf.dbd.lsas': summary,
        });
        sendOspfPacket(sim, adj.a, adj.b, 'ospf.dbd', dbd(1001, lsdbA.rows.map((r) => r.id).join(';')));
        sendOspfPacket(sim, adj.b, adj.a, 'ospf.dbd', dbd(1001, lsdbB.rows.map((r) => r.id).join(';')));
      },
    },
    {
      delay: 40, from: 'Exchange', to: 'Loading', zh: '发现缺失 LSA，发送 Link State Request', en: 'Missing LSAs found; send Link State Request',
      action: () => {
        sendOspfPacket(sim, adj.a, adj.b, 'ospf.lsr', {
          'ospf.type': 3,
          'ospf.lsr.type': 1, 'ospf.lsr.id': idB, 'ospf.lsr.advRouter': idB,
        });
        sendOspfPacket(sim, adj.b, adj.a, 'ospf.lsr', {
          'ospf.type': 3,
          'ospf.lsr.type': 1, 'ospf.lsr.id': idA, 'ospf.lsr.advRouter': idA,
        });
      },
    },
    {
      delay: 50, from: 'Loading', to: 'Full', zh: '收到 LSU 并确认，LSDB 同步完成', en: 'LSU received and acknowledged; LSDB synchronized',
      action: () => {
        sendOspfPacket(sim, adj.a, adj.b, 'ospf.lsu', {
          'ospf.type': 4,
        });
        sendOspfPacket(sim, adj.b, adj.a, 'ospf.lsu', {
          'ospf.type': 4,
        });
        sendOspfPacket(sim, adj.a, adj.b, 'ospf.lsack', {
          'ospf.type': 5,
        });
        sendOspfPacket(sim, adj.b, adj.a, 'ospf.lsack', {
          'ospf.type': 5,
        });
        upsertNeighbor(sim, adj.a, idB, { routerId: idB, iface: adj.aIface, priority: String(prioB), state: 'Full', dr: '0.0.0.0', bdr: '0.0.0.0' }, L('邻接进入 Full', 'Adjacency reaches Full'));
        upsertNeighbor(sim, adj.b, idA, { routerId: idA, iface: adj.bIface, priority: String(prioA), state: 'Full', dr: '0.0.0.0', bdr: '0.0.0.0' }, L('邻接进入 Full', 'Adjacency reaches Full'));
      },
    },
  ];
  for (const st of steps) {
    sim.at(st.delay, () => {
      emitOspfState(sim, adj.a, adj.machineA, st.from, st.to, st.zh, st.en);
      emitOspfState(sim, adj.b, adj.machineB, st.from, st.to, st.zh, st.en);
      st.action();
    });
  }
}

function drSegments(sim: Sim, routers: string[]): Array<{ routers: string[]; ifaces: Map<string, string> }> {
  const routerSet = new Set(routers);
  const segments = new Map<string, Map<string, string>>();
  const addToSegment = (key: string, routerId: string, ifaceId: string) => {
    let seg = segments.get(key);
    if (!seg) { seg = new Map(); segments.set(key, seg); }
    if (!seg.has(routerId)) seg.set(routerId, ifaceId);
  };
  for (const r of routers) {
    const node = sim.node(r);
    let linked = false;
    for (const link of sim.linksOf(r)) {
      if (!link.up) continue;
      const peer = sim.peerOf(link, r);
      if (!routerSet.has(peer.node)) continue;
      const side = link.a.node === r ? link.a : link.b;
      const peerSide = link.a.node === r ? link.b : link.a;
      const iface = sim.iface(r, side.iface);
      const peerIface = sim.iface(peer.node, peerSide.iface);
      if (!iface) continue;
      let key: string;
      if (iface.ip && iface.mask && peerIface?.ip && peerIface.mask) {
        const myPrefix = `${netAddr(iface.ip, iface.mask)}/${maskToPrefix(iface.mask)}`;
        const peerPrefix = `${netAddr(peerIface.ip, peerIface.mask)}/${maskToPrefix(peerIface.mask)}`;
        key = myPrefix === peerPrefix ? `net:${myPrefix}` : `link:${link.id}`;
      } else {
        key = `link:${link.id}`;
      }
      addToSegment(key, r, iface.id);
      linked = true;
    }
    if (!linked) {
      const iface = node.ifaces.find((i) => i.ospf) ?? node.ifaces[0];
      if (!iface) continue;
      const key = iface.ip && iface.mask
        ? `net:${netAddr(iface.ip, iface.mask)}/${maskToPrefix(iface.mask)}`
        : `solo:${r}`;
      addToSegment(key, r, iface.id);
    }
  }
  return [...segments.values()]
    .map((ifaces) => ({ routers: [...ifaces.keys()], ifaces }))
    .filter((seg) => seg.routers.length > 0);
}

export function electDr(sim: Sim, routers: string[], force = false): { dr: string; bdr: string } {
  const segments = drSegments(sim, routers);
  let firstResult = { dr: '0.0.0.0', bdr: '0.0.0.0' };
  segments.forEach((segment, segIndex) => {
    const segRouters = segment.routers;
    const candidates = segRouters.map((id) => {
      const ifaceId = segment.ifaces.get(id);
      const iface = sim.iface(id, ifaceId);
      const priority = iface?.ospf?.priority ?? Number(sim.param('ospf.priority', 1));
      const rid = routerIdOf(sim, id);
      return { id, ifaceId: ifaceId ?? iface?.id ?? '', priority, rid };
    });
    const eligible = candidates.filter((c) => c.priority > 0);
    const sorted = [...eligible].sort((a, b) => (b.priority - a.priority) || (ipToInt(b.rid) - ipToInt(a.rid)));
    // non-preemptive: preserve existing DR/BDR unless forced or no longer eligible/up
    let existingDr = '';
    if (!force) {
      for (const c of candidates) {
        const rows = sim.state.nodes[c.id]?.tables['ospf.neighbor']?.rows ?? [];
        const drRow = rows.find((x) => x.cells.iface === c.ifaceId && x.cells.dr && x.cells.dr !== '0.0.0.0')
          ?? rows.find((x) => x.cells.dr && x.cells.dr !== '0.0.0.0');
        if (drRow) { existingDr = drRow.cells.dr; break; }
      }
    }
    const byRid = new Map(candidates.map((c) => [c.rid, c]));
    let dr: string;
    let bdr: string;
    if (existingDr && byRid.has(existingDr) && (byRid.get(existingDr)!.priority > 0) && !force) {
      dr = existingDr;
      const rest = sorted.filter((c) => c.rid !== existingDr);
      bdr = rest[0]?.rid ?? '0.0.0.0';
    } else {
      dr = sorted[0]?.rid ?? '0.0.0.0';
      bdr = sorted[1]?.rid ?? '0.0.0.0';
    }
    const eliminated = sorted.filter((c) => c.rid !== dr).map((c, idx) => ({
      id: c.rid,
      reason: L(`${c.priority < (sorted[0]?.priority ?? 0) ? '优先级较低' : '优先级相同但 Router ID 较小'}${idx === 0 && c.rid === bdr ? '，成为 BDR' : ''}`,
        `${c.priority < (sorted[0]?.priority ?? 0) ? 'lower priority' : 'same priority, smaller Router ID'}${idx === 0 && c.rid === bdr ? '; becomes BDR' : ''}`),
    }));
    const segmentKey = candidates.map((c) => c.ifaceId).join(',');
    sim.emit('proto.decision', {
      node: segRouters[0],
      data: {
        kind: 'ospf.dr-election',
        candidates: sorted.map((c) => ({ router: c.id, routerId: c.rid, priority: c.priority, iface: c.ifaceId })),
        winner: dr,
        bdr,
        eliminated,
        nonPreemptive: !force,
        segment: segmentKey,
        note: L(
          `网段 [${candidates.map((c) => `${c.id}:${c.ifaceId}`).join(', ')}] DR/BDR 选举：优先级 ${sorted[0]?.priority ?? 0} 最高者 ${dr} 为 DR；相同则 Router ID 最大者胜；${force ? '重新选举' : '非抢占（已存在 DR 时保持不变）'}`,
          `Segment [${candidates.map((c) => `${c.id}:${c.ifaceId}`).join(', ')}] DR/BDR election: highest priority ${sorted[0]?.priority ?? 0} → DR ${dr}; ties broken by highest Router ID; ${force ? 're-election' : 'non-preemptive'}`,
        ),
        rfc: 'RFC 2328 §9.4',
      },
    });
    // update neighbor rows only on this broadcast segment's interfaces
    for (const c of candidates) {
      const table = sim.table(c.id, 'ospf.neighbor');
      for (const row of [...table.rows]) {
        if (row.cells.iface && c.ifaceId && row.cells.iface !== c.ifaceId) continue;
        if (row.cells.iface && c.ifaceId && row.cells.iface !== c.ifaceId) continue;
        const updated: Row = { ...row, cells: { ...row.cells, dr, bdr } };
        sim.updateTableRow(c.id, 'ospf.neighbor', updated, L(`更新 DR/BDR：DR=${dr} BDR=${bdr}`, `Update DR/BDR: DR=${dr} BDR=${bdr}`), 'RFC 2328 §9.4');
      }
    }
    if (segIndex === 0) firstResult = { dr, bdr };
  });
  return firstResult;
}

function routerLinks(sim: Sim): Array<{ a: string; b: string; costAB: number; costBA: number; aIface: string; bIface: string; peerAIp: string; peerBIp: string }> {
  const out: Array<{ a: string; b: string; costAB: number; costBA: number; aIface: string; bIface: string; peerAIp: string; peerBIp: string }> = [];
  for (const link of Object.values(sim.state.links)) {
    if (!link.up) continue;
    const na = sim.state.nodes[link.a.node];
    const nb = sim.state.nodes[link.b.node];
    if (na?.kind !== 'router' || nb?.kind !== 'router') continue;
    const ia = sim.iface(na.id, link.a.iface);
    const ib = sim.iface(nb.id, link.b.iface);
    // RFC 2328 §16.1: path cost uses the cost of the outgoing interface at each hop.
    const fallback = link.cost ?? Number(sim.param('ospf.defaultCost', 10));
    out.push({
      a: na.id, b: nb.id,
      aIface: ia?.id ?? link.a.iface,
      bIface: ib?.id ?? link.b.iface,
      peerAIp: ib?.ip ?? routerIdOf(sim, nb.id),
      peerBIp: ia?.ip ?? routerIdOf(sim, na.id),
      costAB: ia?.cost ?? fallback,
      costBA: ib?.cost ?? fallback,
    });
  }
  return out;
}

function connectedPrefixes(sim: Sim, nodeId: string): string[] {
  const node = sim.node(nodeId);
  const out: string[] = [];
  for (const i of node.ifaces) {
    if (!i.ip || !i.mask) continue;
    const net = netAddr(i.ip, i.mask);
    const prefix = `${net}/${maskToPrefix(i.mask)}`;
    if (!out.includes(prefix)) out.push(prefix);
  }
  return out;
}

export function runOspfSpf(sim: Sim): void {
  const routers = routerNodes(sim);
  if (routers.length === 0) return;
  const links = routerLinks(sim);
  // Dijkstra per source
  for (const src of routers) {
    const dist = new Map<string, number>();
    const prev = new Map<string, { from: string; link: any }>();
    const visited = new Set<string>();
    for (const r of routers) dist.set(r, r === src ? 0 : Infinity);
    for (let iter = 0; iter < routers.length; iter++) {
      let u: string | undefined; let best = Infinity;
      for (const r of routers) {
        if (!visited.has(r) && (dist.get(r) ?? Infinity) < best) { best = dist.get(r)!; u = r; }
      }
      if (!u || best === Infinity) break;
      visited.add(u);
      const candidates: Array<{ to: string; cost: number; total: number }> = [];
      for (const l of links) {
        let v: string | undefined; let cost = 0; let nextFrom = '';
        if (l.a === u) { v = l.b; cost = l.costAB; nextFrom = l.aIface; }
        else if (l.b === u) { v = l.a; cost = l.costBA; nextFrom = l.bIface; }
        if (!v || visited.has(v)) continue;
        const total = best + cost;
        candidates.push({ to: v, cost, total });
        if (total < (dist.get(v) ?? Infinity)) {
          dist.set(v, total);
          prev.set(v, { from: u, link: l });
        }
      }
      sim.emit('proto.decision', {
        node: src,
        data: {
          kind: 'ospf.spf-step',
          addedRouter: u,
          cost: best,
          candidates,
          note: L(`SPF：将 ${u}（开销 ${best}）加入最短路径树，松弛候选链路`, `SPF: add ${u} (cost ${best}) to shortest-path tree; relax candidate links`),
          rfc: 'RFC 2328 §16.1',
        },
      });
    }
    const ownedRows: Row[] = [];
    const allOwned = new Map<string, { owner: string; prefix: string }>();
    for (const owner of routers) for (const prefix of connectedPrefixes(sim, owner)) allOwned.set(`${owner}|${prefix}`, { owner, prefix });
    // install routes to remote prefixes
    const installedPrefixes = new Set<string>();
    for (const r of routers) {
      if (r === src) continue;
      const d = dist.get(r);
      if (!Number.isFinite(d)) continue;
      // find first hop from src toward r
      let cur = r;
      while (prev.get(cur)?.from !== src && prev.get(cur)) cur = prev.get(cur)!.from;
      const first = prev.get(cur);
      if (!first) continue;
      const link = first.link;
      let nextHopIp = '';
      let outIface = '';
      if (link.a === src) { nextHopIp = link.peerAIp; outIface = link.aIface; }
      else { nextHopIp = link.peerBIp; outIface = link.bIface; }
      for (const prefix of connectedPrefixes(sim, r)) {
        const key = `${prefix}`;
        // don't override routes to our own connected networks
        if (connectedPrefixes(sim, src).includes(prefix)) continue;
        const id = `route:${src}:${prefix}`;
        const row: Row = {
          id,
          cells: { prefix, nextHop: nextHopIp, iface: outIface, metric: String(d), source: 'OSPF' },
          meta: { source: L(`OSPF SPF（经 ${r}）`, `OSPF SPF (via ${r})`), rfc: 'RFC 2328 §16', updatedAt: sim.now },
        };
        installedPrefixes.add(prefix);
        ownedRows.push(row);
      }
    }
    const table = sim.table(src, 'route');
    for (const row of ownedRows) {
      const exists = table.rows.some((x) => x.id === row.id);
      if (exists) sim.updateTableRow(src, 'route', row, L('SPF 重算路由：更新下一跳/度量', 'SPF recompute: update next hop/metric'), 'RFC 2328 §16');
      else sim.emitTable(src, 'route', row, L('SPF 写入路由表', 'SPF installs route'), 'RFC 2328 §16');
    }
    // remove stale OSPF routes that are no longer reachable
    const stale = table.rows.filter((x) => x.cells.source === 'OSPF' && !installedPrefixes.has(x.cells.prefix));
    for (const row of stale) {
      const t = sim.table(src, 'route');
      const idx = t.rows.findIndex((x) => x.id === row.id);
      if (idx >= 0) t.rows.splice(idx, 1);
      sim.emit('table.remove', { node: src, table: { kind: 'route', rowId: row.id }, data: { rowId: row.id, remove: [row.id], reason: L('SPF 重算：前缀不可达，撤销路由', 'SPF recompute: prefix unreachable, withdraw route'), rfc: 'RFC 2328 §16' } });
    }
    sim.emit('proto.decision', {
      node: src,
      data: {
        kind: 'ospf.route-install',
        routes: ownedRows.map((r) => ({ prefix: r.cells.prefix, metric: r.cells.metric, nextHop: r.cells.nextHop })),
        note: L(`SPF 完成：向路由表写入/更新 ${ownedRows.length} 条区域间/区域内路由`, `SPF complete: install/update ${ownedRows.length} routes`),
        rfc: 'RFC 2328 §16',
      },
    });
  }
}

function advertiseRouterLsa(sim: Sim, nodeId: string): void {
  const rid = routerIdOf(sim, nodeId);
  for (const link of sim.linksOf(nodeId)) {
    const peer = sim.peerOf(link, nodeId);
    const peerNode = sim.state.nodes[peer.node];
    if (!peerNode) continue;
    const iface = sim.iface(nodeId, link.a.node === nodeId ? link.a.iface : link.b.iface);
    const cost = iface?.cost ?? link.cost ?? Number(sim.param('ospf.defaultCost', 10));
    const lsid = peerNode.kind === 'router' ? routerIdOf(sim, peerNode.id) : netAddr(iface?.ip ?? '0.0.0.0', iface?.mask ?? '0.0.0.0');
    const row: Row = {
      id: `ospf.lsdb:${nodeId}:1:${lsid}:${rid}`,
      cells: {
        type: '1 (Router-LSA)', lsid, advRouter: rid, seq: '0x80000001', age: '0',
        metric: `${cost}${link.up ? '' : ' (down)'}`,
      },
      meta: { source: L('Router-LSA 泛洪', 'Router-LSA flooding'), rfc: 'RFC 2328 §12.4.1' },
    };
    const table = sim.table(nodeId, 'ospf.lsdb');
    if (table.rows.some((r) => r.id === row.id)) sim.updateTableRow(nodeId, 'ospf.lsdb', row, L('刷新 Router-LSA', 'Refresh Router-LSA'), 'RFC 2328 §12.4.1');
    else sim.emitTable(nodeId, 'ospf.lsdb', row, L('产生 Router-LSA', 'Originate Router-LSA'), 'RFC 2328 §12.4.1');
  }
}

function floodLsa(sim: Sim, originNode: string): void {
  advertiseRouterLsa(sim, originNode);
  const routers = routerNodes(sim);
  const origins = [...sim.table(originNode, 'ospf.lsdb').rows];
  if (origins.length === 0) return;
  for (const r of routers) {
    if (r === originNode) continue;
    for (const origin of origins) {
      const exists = sim.table(r, 'ospf.lsdb').rows.some((x) => x.id === origin.id);
      const row: Row = { ...origin, id: origin.id, meta: { ...origin.meta, reason: L(`从 ${originNode} 泛洪收到`, `Received by flooding from ${originNode}`) } };
      if (exists) sim.updateTableRow(r, 'ospf.lsdb', row, L('收到更新的 LSA', 'Updated LSA received'), 'RFC 2328 §13');
      else sim.emitTable(r, 'ospf.lsdb', row, L('泛洪写入 LSDB', 'Flooded into LSDB'), 'RFC 2328 §13');
      sim.emit('proto.decision', {
        node: r,
        data: {
          kind: 'ospf.lsa-flood',
          origin: originNode,
          lsaId: origin.id,
          note: L(`${r} 收到 ${originNode} 泛洪的 Router-LSA 并写入 LSDB`, `${r} receives Router-LSA flooded by ${originNode} and installs into LSDB`),
          rfc: 'RFC 2328 §13',
        },
      });
    }
  }
}

export const ospfActions = {
  'ospf.neighbor'(sim: Sim, _args: any) {
    const adjs = routerAdjacencies(sim);
    adjs.forEach((adj, i) => {
      sim.at(i * 80, () => establishAdjacency(sim, adj));
    });
  },
  'ospf.dr'(sim: Sim, args: any) {
    const routers: string[] = args.routers ?? routerNodes(sim);
    electDr(sim, routers, !!args.force);
  },
  'ospf.flood'(sim: Sim, args: any) {
    const nodes: string[] = args.origins ?? routerNodes(sim);
    nodes.forEach((r, i) => sim.at(i * 100, () => floodLsa(sim, r)));
  },
  'ospf.spf'(sim: Sim, _args: any) {
    runOspfSpf(sim);
  },
  'ospf.set-priority'(sim: Sim, args: any) {
    const iface = sim.iface(String(args.node), args.iface ? String(args.iface) : undefined);
    if (iface) {
      iface.ospf = { ...(iface.ospf ?? {}), priority: Number(args.priority ?? 1) };
      sim.emit('explain.marker', {
        node: String(args.node), iface: iface.id,
        data: { text: L(`${args.node} ${iface.id} 优先级调整为 ${args.priority}（非抢占：已有 DR 不因更高优先级而改变）`, `${args.node} ${iface.id} priority set to ${args.priority} (non-preemptive: existing DR is not replaced by higher priority)`) },
      });
    }
    electDr(sim, (args.routers as string[]) ?? routerNodes(sim), false);
  },
  'ospf.converge'(sim: Sim, args: any) {
    const linkId = args.link ? String(args.link) : Object.values(sim.state.links).find((l) => !l.up)?.id;
    if (linkId) {
      const link = sim.link(linkId);
      if (link.up) sim.changeLink(linkId, false, 'ospf-failure');
      // trigger dead timer event (not waiting full 40s in demo timeline; emit timer start+expire)
      const ends = [link.a.node, link.b.node].filter((id) => sim.state.nodes[id]?.kind === 'router');
      for (const r of ends) {
        const peerId = r === link.a.node ? link.b.node : link.a.node;
        const peerRid = sim.state.nodes[peerId]?.kind === 'router' ? routerIdOf(sim, peerId) : undefined;
        sim.emit('proto.timer', { node: r, data: { timer: 'OSPF Dead', phase: 'expire', durationMs: Number(sim.param('ospf.deadSeconds', 40)) * 1000, reason: 'link-down' } });
        const nbrs = sim.table(r, 'ospf.neighbor').rows;
        for (const nbr of nbrs) {
          // Only the neighbor reachable via the failed link fails; unrelated Full adjacencies stay up.
          if (peerRid && nbr.cells.routerId !== peerRid) continue;
          if (!peerRid && nbr.cells.iface !== (r === link.a.node ? link.a.iface : link.b.iface)) continue;
          if (nbr.cells.state !== 'Down') {
            const updated = { ...nbr, cells: { ...nbr.cells, state: 'Down' } };
            sim.updateTableRow(r, 'ospf.neighbor', updated, L(`链路 ${linkId} 故障，邻居失效`, `Link ${linkId} failed; neighbor down`), 'RFC 2328 §10.3');
          }
        }
      }
    }
    for (const r of routerNodes(sim)) floodLsa(sim, r);
    runOspfSpf(sim);
  },
};
