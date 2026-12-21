import type { Localized, Packet, Row } from '../types.ts';
import { makeEthFrame, linkLocalIpv6 } from './helpers.ts';
import { serializeFields, checksum16, parseIPv6, layerFields, findLayer, setField, ipToInt } from '../packet.ts';
import { stateMachines } from '../defs.ts';
import type { Sim } from '../sim.ts';
import { dispatchFrame } from './dispatch.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

function routerIdOf(sim: Sim, nodeId: string): string {
  return sim.node(nodeId).routerId ?? '0.0.0.0';
}

function ipv6Bytes(ip: string): number[] {
  const v = parseIPv6(ip);
  const out: number[] = [];
  for (let i = 15; i >= 0; i--) out.push(Number((v >> BigInt(i * 8)) & 0xffn));
  return out;
}

function ospfv3Checksum(srcIp: string, dstIp: string, packetLen: number, fields: Record<string, number | string>, defKey: string, extra: number[]): number {
  const vals = { ...fields, 'ospfv3.checksum': 0 };
  const body = [...serializeFields(defKey, vals), ...extra];
  const pseudo = [...ipv6Bytes(srcIp), ...ipv6Bytes(dstIp), (packetLen >>> 24) & 255, (packetLen >>> 16) & 255, (packetLen >>> 8) & 255, packetLen & 255, 0, 0, 0, 89];
  return checksum16([...pseudo, ...body]);
}

function v3RouterIdsPayload(raw: unknown): number[] {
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

function sendOspfv3Packet(
  sim: Sim,
  fromNode: string,
  toNode: string,
  defKey: string,
  values: Record<string, number | string>,
  extraPayload: number[] = [],
  multicast = false,
): void {
  const link = sim.linksOf(fromNode).find((l) => sim.peerOf(l, fromNode).node === toNode && l.up)
    ?? sim.linksOf(fromNode).find((l) => l.up);
  if (!link) return;
  const side = link.a.node === fromNode ? link.a : link.b;
  const iface = sim.iface(fromNode, side.iface);
  const peer = sim.peerOf(link, fromNode);
  const peerIface = sim.iface(peer.node, peer.iface);
  if (!iface || !peerIface) return;
  const srcIp = linkLocalIpv6(sim, fromNode, iface);
  const dstIp = multicast ? 'ff02::5' : linkLocalIpv6(sim, peer.node, peerIface);
  if (!srcIp || !dstIp) return;
  const dstMac = multicast ? '33:33:00:00:00:05' : sim.macOf(peer.node, peerIface.id);
  const baseValues: Record<string, number | string> = {
    'ospfv3.version': 3,
    'ospfv3.routerId': routerIdOf(sim, fromNode),
    'ospfv3.areaId': '0.0.0.0',
    'ospfv3.checksum': 0,
    'ospfv3.instanceId': 0,
    'ospfv3.reserved': 0,
    ...values,
  };
  let payload = [...extraPayload];
  // RFC 5340 §A.3.2: Hello carries a variable-length list of neighbor Router IDs (4 bytes each).
  if (defKey === 'ospfv3.hello') {
    const neighborBytes = v3RouterIdsPayload(baseValues['ospfv3.hello.neighbors']);
    if (neighborBytes.length) payload = [...payload, ...neighborBytes];
  }
  baseValues['ospfv3.packetLen'] = 0;
  baseValues['ospfv3.checksum'] = 0;
  const headerLen = serializeFields(defKey, baseValues).length;
  const packetLen = headerLen + payload.length;
  baseValues['ospfv3.packetLen'] = packetLen;
  const csum = ospfv3Checksum(srcIp, dstIp, packetLen, baseValues, defKey, payload);
  baseValues['ospfv3.checksum'] = csum;
  const ospfBytesLen = serializeFields(defKey, baseValues).length + payload.length;
  const p = makeEthFrame(sim, {
    dstMac,
    srcMac: sim.macOf(fromNode, iface.id),
    etherType: 0x86dd,
    inner: [
      {
        defKey: 'ipv6',
        values: {
          'ipv6.version': 6, 'ipv6.trafficClass': 0, 'ipv6.flowLabel': 0,
          'ipv6.payloadLen': ospfBytesLen,
          'ipv6.nextHeader': 89,
          'ipv6.hopLimit': 1,
          'ipv6.src': srcIp,
          'ipv6.dst': dstIp,
        },
      },
      { defKey, values: baseValues, ...(payload.length ? { payloadBytes: payload } : {}) },
    ],
  });
  sim.transmit({
    packet: p, fromNode, iface: iface.id,
    onArrive: (s, n, i) => dispatchFrame(s, n, i, p),
  });
}

export function handleOspfv3Frame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const ospf = packet.layers.find((l) => l.proto === 'ospfv3');
  if (!ospf) return;
  const f = layerFields(ospf);
  sim.emit('app.recv', {
    node: nodeId, iface: ifaceId, packet: packet.id,
    data: {
      action: 'ospfv3.recv',
      type: Number(f['ospfv3.type']),
      routerId: f['ospfv3.routerId'],
      instanceId: f['ospfv3.instanceId'],
      version: f['ospfv3.version'],
    },
  });
}

function upsertNeighborV3(sim: Sim, nodeId: string, peerId: string, iface: string, priority: number, state: string, reason: Localized) {
  const id = `ospf.neighbor:${nodeId}:${peerId}`;
  const row: Row = {
    id,
    cells: { routerId: peerId, iface, priority: String(priority), state, dr: '0.0.0.0', bdr: '0.0.0.0' },
    meta: { source: L('OSPFv3 Hello', 'OSPFv3 Hello'), rfc: 'RFC 5340 §4.2' },
  };
  const table = sim.table(nodeId, 'ospf.neighbor');
  if (table.rows.some((r) => r.id === id)) sim.updateTableRow(nodeId, 'ospf.neighbor', row, reason, 'RFC 5340 §4.2');
  else sim.emitTable(nodeId, 'ospf.neighbor', row, reason, 'RFC 5340 §4.2');
}

function emitV3State(sim: Sim, nodeId: string, peerRid: string, from: string, to: string, zh: string, en: string) {
  if (from === to) return;
  sim.emit('proto.state', {
    node: nodeId,
    data: {
      machine: `ospf.neighbor:${nodeId}:${peerRid}`,
      proto: 'ospf',
      states: stateMachines['ospf.neighbor'].states.map((s) => s.name),
      from, to,
      reason: L(zh, en),
      rfc: 'RFC 5340 §4.2 / RFC 2328 §10.3',
    },
  });
}

function helloV3(sim: Sim, nodeId: string, ifaceId: string, neighbors: string[]): Record<string, number | string> {
  const iface = sim.iface(nodeId, ifaceId);
  return {
    'ospfv3.type': 1,
    'ospfv3.hello.interfaceId': 1,
    'ospfv3.hello.priority': iface?.ospf?.priority ?? Number(sim.param('ospf.priority', 1)),
    'ospfv3.hello.options': 0,
    'ospfv3.hello.helloInterval': iface?.ospf?.hello ?? Number(sim.param('ospf.helloSeconds', 10)),
    'ospfv3.hello.deadInterval': iface?.ospf?.dead ?? Number(sim.param('ospf.deadSeconds', 40)),
    'ospfv3.hello.dr': '0.0.0.0',
    'ospfv3.hello.bdr': '0.0.0.0',
    'ospfv3.hello.neighbors': neighbors.join(','),
    '_neighborsCount': neighbors.length,
  };
}


function routerNodesV3(sim: Sim): string[] {
  return Object.values(sim.state.nodes).filter((n) => n.kind === 'router').map((n) => n.id);
}

function routerLinksV3(sim: Sim): Array<{ a: string; b: string; costAB: number; costBA: number; aIface: string; bIface: string; peerAIp: string; peerBIp: string }> {
  const out: Array<{ a: string; b: string; costAB: number; costBA: number; aIface: string; bIface: string; peerAIp: string; peerBIp: string }> = [];
  for (const link of Object.values(sim.state.links)) {
    if (!link.up) continue;
    const na = sim.state.nodes[link.a.node];
    const nb = sim.state.nodes[link.b.node];
    if (na?.kind !== 'router' || nb?.kind !== 'router') continue;
    const ia = sim.iface(na.id, link.a.iface);
    const ib = sim.iface(nb.id, link.b.iface);
    const fallback = link.cost ?? Number(sim.param('ospf.defaultCost', 10));
    out.push({
      a: na.id, b: nb.id,
      aIface: ia?.id ?? link.a.iface,
      bIface: ib?.id ?? link.b.iface,
      peerAIp: ib?.ip ?? '::',
      peerBIp: ia?.ip ?? '::',
      costAB: ia?.cost ?? fallback,
      costBA: ib?.cost ?? fallback,
    });
  }
  return out;
}

function connectedPrefixesV3(sim: Sim, nodeId: string): Array<{ prefix: string; iface: string; cost: number }> {
  const node = sim.node(nodeId);
  const out: Array<{ prefix: string; iface: string; cost: number }> = [];
  for (const i of node.ifaces) {
    if (!i.ipv6Prefix) continue;
    if (out.some((x) => x.prefix === i.ipv6Prefix)) continue;
    out.push({ prefix: i.ipv6Prefix, iface: i.id, cost: i.cost ?? Number(sim.param('ospf.defaultCost', 10)) });
  }
  return out;
}

function putLsaRow(sim: Sim, nodeId: string, row: Row, reason: Localized): void {
  const table = sim.table(nodeId, 'ospf.lsdb');
  if (table.rows.some((r) => r.id === row.id)) sim.updateTableRow(nodeId, 'ospf.lsdb', row, reason, row.meta?.rfc ?? 'RFC 5340');
  else sim.emitTable(nodeId, 'ospf.lsdb', row, reason, row.meta?.rfc ?? 'RFC 5340');
}

function electDrV3(sim: Sim, routers: string[], force = false): { dr: string; bdr: string } {
  const candidates = routers.map((id) => {
    const iface = sim.iface(id);
    const priority = iface?.ospf?.priority ?? Number(sim.param('ospf.priority', 1));
    return { id, priority, rid: routerIdOf(sim, id) };
  });
  const eligible = candidates.filter((c) => c.priority > 0);
  const sorted = [...eligible].sort((a, b) => (b.priority - a.priority) || (ipToInt(b.rid) - ipToInt(a.rid)));
  let existingDr = '';
  if (!force) {
    for (const r of candidates) {
      const rows = sim.state.nodes[r.id]?.tables['ospf.neighbor']?.rows ?? [];
      const drRow = rows.find((x) => x.cells.dr && x.cells.dr !== '0.0.0.0');
      if (drRow) { existingDr = drRow.cells.dr; break; }
    }
  }
  const byRid = new Map(candidates.map((c) => [c.rid, c]));
  let dr: string;
  let bdr: string;
  if (existingDr && byRid.has(existingDr) && byRid.get(existingDr)!.priority > 0 && !force) {
    dr = existingDr;
    const rest = sorted.filter((c) => c.rid !== existingDr);
    bdr = rest[0]?.rid ?? '0.0.0.0';
  } else {
    dr = sorted[0]?.rid ?? '0.0.0.0';
    bdr = sorted[1]?.rid ?? '0.0.0.0';
  }
  sim.emit('proto.decision', {
    node: routers[0],
    data: {
      kind: 'ospfv3.dr-election',
      candidates: sorted.map((c) => ({ router: c.id, routerId: c.rid, priority: c.priority })),
      winner: dr,
      bdr,
      nonPreemptive: !force,
      note: L(
        `OSPFv3 DR/BDR 选举：优先级最高者 ${dr} 为 DR，其次 ${bdr} 为 BDR（优先级相同比较 Router ID）；${force ? '重新选举' : '非抢占，已有 DR 保持不变'}。DR/BDR 用 Router ID 标识而非 IP 地址。`,
        `OSPFv3 DR/BDR election: highest priority ${dr} becomes DR, next ${bdr} becomes BDR (ties by Router ID); ${force ? 're-election' : 'non-preemptive, an existing DR stays'}. DR/BDR are identified by Router ID, not IP address.`,
      ),
      rfc: 'RFC 5340 §4.2.2 / RFC 2328 §9.4',
    },
  });
  for (const r of routers) {
    const table = sim.table(r, 'ospf.neighbor');
    for (const row of [...table.rows]) {
      const updated: Row = { ...row, cells: { ...row.cells, dr, bdr } };
      sim.updateTableRow(r, 'ospf.neighbor', updated, L(`更新 DR/BDR：DR=${dr} BDR=${bdr}`, `Update DR/BDR: DR=${dr} BDR=${bdr}`), 'RFC 5340 §4.2.2 / RFC 2328 §9.4');
    }
  }
  return { dr, bdr };
}

function originateV3Lsas(sim: Sim, nodeId: string): Row[] {
  const rid = routerIdOf(sim, nodeId);
  const rows: Row[] = [];
  const links = sim.linksOf(nodeId).filter((l) => l.up);
  let totalCost = 0;
  for (const link of links) {
    const iface = sim.iface(nodeId, link.a.node === nodeId ? link.a.iface : link.b.iface);
    totalCost += iface?.cost ?? link.cost ?? Number(sim.param('ospf.defaultCost', 10));
  }
  rows.push({
    id: `ospf.lsdb:${nodeId}:0x2001:${rid}`,
    cells: {
      type: '0x2001 Router-LSA', lsid: rid, advRouter: rid, seq: '0x80000001', age: '0',
      metric: String(totalCost),
    },
    meta: { source: L('OSPFv3 Router-LSA（区域泛洪）', 'OSPFv3 Router-LSA (area scope)'), rfc: 'RFC 5340 §4.4.3.2' },
  });
  for (const iface of sim.node(nodeId).ifaces) {
    const ifId = iface.id || iface.name;
    rows.push({
      id: `ospf.lsdb:${nodeId}:0x0008:${ifId}`,
      cells: {
        type: '0x0008 Link-LSA', lsid: ifId, advRouter: rid, seq: '0x80000001', age: '0',
        metric: '-',
      },
      meta: { source: L('OSPFv3 Link-LSA（仅本地链路泛洪）', 'OSPFv3 Link-LSA (link-local flooding)'), rfc: 'RFC 5340 §4.4.3.8' },
    });
    if (iface.ipv6Prefix) {
      rows.push({
        id: `ospf.lsdb:${nodeId}:0x2009:${iface.ipv6Prefix}`,
        cells: {
          type: '0x2009 Intra-Area-Prefix-LSA', lsid: iface.ipv6Prefix, advRouter: rid,
          seq: '0x80000001', age: '0', metric: String(iface.cost ?? Number(sim.param('ospf.defaultCost', 10))),
        },
        meta: { source: L('OSPFv3 Intra-Area-Prefix-LSA（区域泛洪）', 'OSPFv3 Intra-Area-Prefix-LSA (area scope)'), rfc: 'RFC 5340 §4.4.3.9' },
      });
    }
  }
  return rows;
}

function runOspfv3Flood(sim: Sim): void {
  const routers = routerNodesV3(sim);
  routers.forEach((origin, i) => {
    sim.at(i * 60, () => {
      const rows = originateV3Lsas(sim, origin);
      for (const row of rows) putLsaRow(sim, origin, row, L('产生 OSPFv3 LSA', 'Originate OSPFv3 LSA'));
      for (const receiver of routers) {
        if (receiver === origin) continue;
        const incoming = rows.filter((row) => {
          const marker = ':0x0008:';
          if (!row.id.includes(marker)) return true;
          // Link-LSA 只在该接口所属的本地链路上泛洪，绝不跨越链路
          const ifaceId = row.id.slice(row.id.indexOf(marker) + marker.length);
          return sim.linksOf(origin).some((link) => {
            if (!link.up) return false;
            const peer = sim.peerOf(link, origin);
            if (peer.node !== receiver || sim.state.nodes[receiver]?.kind !== 'router') return false;
            const originSide = link.a.node === origin ? link.a : link.b;
            return originSide.iface === ifaceId;
          });
        });
        for (const row of incoming) {
          const copy: Row = {
            ...row,
            meta: { ...row.meta, reason: L(`从 ${origin} 泛洪收到`, `Received by flooding from ${origin}`) },
          };
          putLsaRow(sim, receiver, copy, L('泛洪写入 LSDB', 'Flooded into LSDB'));
        }
        if (incoming.length > 0) {
          const areaCount = incoming.filter((r) => !r.id.includes(':0x0008:')).length;
          const linkCount = incoming.length - areaCount;
          sim.emit('proto.decision', {
            node: receiver,
            data: {
              kind: 'ospfv3.lsa-flood',
              origin,
              count: incoming.length,
              note: L(
                `${receiver} 收到 ${origin} 泛洪的 ${areaCount} 条区域范围 LSA${linkCount ? `与 ${linkCount} 条链路本地 Link-LSA` : ''}并写入 LSDB`,
                `${receiver} receives ${areaCount} area-scoped LSA(s)${linkCount ? ` and ${linkCount} link-local Link-LSA(s)` : ''} flooded by ${origin} and installs them into LSDB`,
              ),
              rfc: 'RFC 5340 §2.3 / §4.4.3',
            },
          });
        }
      }
    });
  });
}

function runOspfv3Spf(sim: Sim): void {
  const routers = routerNodesV3(sim);
  if (routers.length === 0) return;
  const links = routerLinksV3(sim);
  for (const src of routers) {
    const dist = new Map<string, number>();
    const prev = new Map<string, { from: string; link: any }>();
    const visited = new Set<string>();
    for (const r of routers) dist.set(r, r === src ? 0 : Infinity);
    for (let iter = 0; iter < routers.length; iter++) {
      let u: string | undefined;
      let best = Infinity;
      for (const r of routers) {
        if (!visited.has(r) && (dist.get(r) ?? Infinity) < best) { best = dist.get(r)!; u = r; }
      }
      if (!u || best === Infinity) break;
      visited.add(u);
      const candidates: Array<{ to: string; cost: number; total: number }> = [];
      for (const l of links) {
        let v: string | undefined;
        let cost = 0;
        if (l.a === u) { v = l.b; cost = l.costAB; }
        else if (l.b === u) { v = l.a; cost = l.costBA; }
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
          kind: 'ospfv3.spf-step',
          addedRouter: u,
          cost: best,
          candidates,
          note: L(`OSPFv3 SPF：将 ${u}（开销 ${best}）加入最短路径树，松弛候选链路`, `OSPFv3 SPF: add ${u} (cost ${best}) to the shortest-path tree; relax candidate links`),
          rfc: 'RFC 5340 §4.8',
        },
      });
    }
    const ownPrefixes = new Set(connectedPrefixesV3(sim, src).map((p) => p.prefix));
    const bestRoutes = new Map<string, { prefix: string; metric: number; nextHop: string; outIface: string; owner: string }>();
    for (const r of routers) {
      if (r === src) continue;
      const d = dist.get(r);
      if (!Number.isFinite(d)) continue;
      let cur = r;
      while (prev.get(cur)?.from !== src && prev.get(cur)) cur = prev.get(cur)!.from;
      const first = prev.get(cur);
      if (!first) continue;
      const link = first.link;
      let nextHop = '';
      let outIface = '';
      if (link.a === src) { nextHop = link.peerAIp; outIface = link.aIface; }
      else { nextHop = link.peerBIp; outIface = link.bIface; }
      for (const p of connectedPrefixesV3(sim, r)) {
        if (ownPrefixes.has(p.prefix)) continue;
        const prevBest = bestRoutes.get(p.prefix);
        if (!prevBest || d! < prevBest.metric || (d === prevBest.metric && r < prevBest.owner)) {
          bestRoutes.set(p.prefix, { prefix: p.prefix, metric: d!, nextHop, outIface, owner: r });
        }
      }
    }
    const table = sim.table(src, 'route');
    const installed = new Set<string>();
    for (const route of bestRoutes.values()) {
      const id = `route:${src}:${route.prefix}`;
      installed.add(route.prefix);
      const row: Row = {
        id,
        cells: { prefix: route.prefix, nextHop: route.nextHop, iface: route.outIface, metric: String(route.metric), source: 'OSPFv3' },
        meta: { source: L(`OSPFv3 SPF（经 ${route.owner}）`, `OSPFv3 SPF (via ${route.owner})`), rfc: 'RFC 5340 §4.8', updatedAt: sim.now },
      };
      if (table.rows.some((x) => x.id === id)) sim.updateTableRow(src, 'route', row, L('SPF 重算路由：更新下一跳/度量', 'SPF recompute: update next hop/metric'), 'RFC 5340 §4.8');
      else sim.emitTable(src, 'route', row, L('SPF 写入 IPv6 路由表', 'SPF installs IPv6 route'), 'RFC 5340 §4.8');
    }
    for (const row of [...table.rows]) {
      if (row.cells.source !== 'OSPFv3' || installed.has(row.cells.prefix)) continue;
      const idx = table.rows.findIndex((x) => x.id === row.id);
      if (idx >= 0) table.rows.splice(idx, 1);
      sim.emit('table.remove', {
        node: src, table: { kind: 'route', rowId: row.id },
        data: { rowId: row.id, remove: [row.id], reason: L('SPF 重算：IPv6 前缀不可达，撤销路由', 'SPF recompute: IPv6 prefix unreachable, withdraw route'), rfc: 'RFC 5340 §4.8' },
      });
    }
    sim.emit('proto.decision', {
      node: src,
      data: {
        kind: 'ospfv3.route-install',
        routes: [...bestRoutes.values()].map((r) => ({ prefix: r.prefix, metric: r.metric, nextHop: r.nextHop })),
        note: L(`OSPFv3 SPF 完成：向 IPv6 路由表写入/更新 ${bestRoutes.size} 条区域内前缀路由`, `OSPFv3 SPF complete: install/update ${bestRoutes.size} intra-area prefix routes`),
        rfc: 'RFC 5340 §4.8',
      },
    });
  }
}

function convergeV3(sim: Sim, linkId: string): void {
  const link = sim.link(linkId);
  if (!link) return;
  if (link.up) sim.changeLink(linkId, false, 'ospfv3-failure');
  const ends = [link.a.node, link.b.node].filter((id) => sim.state.nodes[id]?.kind === 'router');
  for (const r of ends) {
    const peer = r === link.a.node ? link.b.node : link.a.node;
    const peerRid = routerIdOf(sim, peer);
    sim.emit('proto.timer', { node: r, data: { timer: 'OSPFv3 Dead', phase: 'expire', durationMs: Number(sim.param('ospf.deadSeconds', 40)) * 1000, reason: 'link-down' } });
    const table = sim.table(r, 'ospf.neighbor');
    for (const row of [...table.rows]) {
      if (row.cells.routerId === peerRid && row.cells.state !== 'Down') {
        sim.updateTableRow(r, 'ospf.neighbor', { ...row, cells: { ...row.cells, state: 'Down', dr: '0.0.0.0', bdr: '0.0.0.0' } }, L(`链路 ${linkId} 故障，邻居失效`, `Link ${linkId} failed; neighbor down`), 'RFC 5340 §4.2.2 / RFC 2328 §10.3');
      }
    }
  }
  // Refresh LSAs on remaining routers and re-flood; stale routes are withdrawn by SPF
  for (const r of routerNodesV3(sim)) {
    for (const row of originateV3Lsas(sim, r)) {
      putLsaRow(sim, r, row, L('链路故障后刷新 LSA', 'Refresh LSA after link failure'));
    }
  }
  runOspfv3Flood(sim);
  runOspfv3Spf(sim);
}

export const ospfv3Actions = {
  'ospf.v3-neighbor'(sim: Sim, _args: any) {
    const routers = Object.values(sim.state.nodes).filter((n) => n.kind === 'router').map((n) => n.id);
    const links = Object.values(sim.state.links).filter((l) => l.up && sim.state.nodes[l.a.node]?.kind === 'router' && sim.state.nodes[l.b.node]?.kind === 'router');
    if (links.length === 0 && routers.length >= 2) {
      // fall back to first pair without a physical link only for event demonstration
      links.push({ id: 'virtual', a: { node: routers[0], iface: 'eth0' }, b: { node: routers[1], iface: 'eth0' }, layer: 'L3', up: true, delayMs: 20, loss: 0, lossMode: 'first', mtu: 1500 });
    }
    const seen = new Set<string>();
    let idx = 0;
    for (const link of links) {
      const a = link.a.node, b = link.b.node;
      const key = [a, b].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const aIface = sim.iface(a, link.a.node === a ? link.a.iface : link.b.iface);
      const bIface = sim.iface(b, link.a.node === b ? link.a.iface : link.b.iface);
      if (!aIface || !bIface) continue;
      const idA = routerIdOf(sim, a), idB = routerIdOf(sim, b);
      const prioA = aIface.ospf?.priority ?? Number(sim.param('ospf.priority', 1));
      const prioB = bIface.ospf?.priority ?? Number(sim.param('ospf.priority', 1));
      const baseDelay = idx * 120;
      idx++;
      const steps: Array<{ delay: number; from: string; to: string; zh: string; en: string; action: () => void }> = [
        {
          delay: 0, from: 'Down', to: 'Init', zh: '收到邻居 Hello（OSPFv3 使用 IPv6 链路本地地址）', en: 'Hello received (OSPFv3 uses IPv6 link-local addresses)',
          action: () => {
            sendOspfv3Packet(sim, a, b, 'ospfv3.hello', helloV3(sim, a, aIface.id, []), [], true);
            sendOspfv3Packet(sim, b, a, 'ospfv3.hello', helloV3(sim, b, bIface.id, []), [], true);
            upsertNeighborV3(sim, a, idB, aIface.id, prioB, 'Init', L('收到 Hello', 'Hello received'));
            upsertNeighborV3(sim, b, idA, bIface.id, prioA, 'Init', L('收到 Hello', 'Hello received'));
          },
        },
        {
          delay: 10, from: 'Init', to: '2-Way', zh: 'Hello 邻居列表包含本端 Router ID，确认双向通信', en: 'Hello neighbor list contains local Router ID; bidirectional confirmed',
          action: () => {
            sendOspfv3Packet(sim, a, b, 'ospfv3.hello', helloV3(sim, a, aIface.id, [idB]), [], true);
            sendOspfv3Packet(sim, b, a, 'ospfv3.hello', helloV3(sim, b, bIface.id, [idA]), [], true);
            upsertNeighborV3(sim, a, idB, aIface.id, prioB, '2-Way', L('进入 2-Way', 'Enter 2-Way'));
            upsertNeighborV3(sim, b, idA, bIface.id, prioA, '2-Way', L('进入 2-Way', 'Enter 2-Way'));
            const master = ipToInt(idA) > ipToInt(idB) ? idA : idB;
            sim.emit('proto.decision', {
              node: a,
              data: {
                kind: 'ospfv3.master-slave',
                routerA: idA, routerB: idB, master,
                note: L(`OSPFv3 主从协商：Router ID 较大者 ${master} 为 Master（DD Sequence Number 主导）`, `OSPFv3 master/slave: higher Router ID ${master} becomes Master (owns DD sequence number)`),
                rfc: 'RFC 5340 §A.3.3',
              },
            });
          },
        },
        {
          delay: 20, from: '2-Way', to: 'ExStart', zh: '发送空 DBD 开始主从协商', en: 'Send empty DBD; start master/slave negotiation',
          action: () => {
            const dbd = { 'ospfv3.type': 2 };
            const extra = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
            sendOspfv3Packet(sim, a, b, 'ospfv3', dbd, extra);
            sendOspfv3Packet(sim, b, a, 'ospfv3', dbd, extra);
          },
        },
        {
          delay: 30, from: 'ExStart', to: 'Exchange', zh: '交换 DBD（LSA 首部摘要）', en: 'Exchange DBDs (LSA header summaries)',
          action: () => {
            const dbd = { 'ospfv3.type': 2 };
            const extra = new Array(20).fill(0);
            sendOspfv3Packet(sim, a, b, 'ospfv3', dbd, extra);
            sendOspfv3Packet(sim, b, a, 'ospfv3', dbd, extra);
          },
        },
        {
          delay: 40, from: 'Exchange', to: 'Loading', zh: '发送 Link State Request 请求缺失 LSA', en: 'Send Link State Request for missing LSAs',
          action: () => {
            sendOspfv3Packet(sim, a, b, 'ospfv3', { 'ospfv3.type': 3 }, [0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
            sendOspfv3Packet(sim, b, a, 'ospfv3', { 'ospfv3.type': 3 }, [0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0]);
          },
        },
        {
          delay: 50, from: 'Loading', to: 'Full', zh: 'LSU 泛洪并确认，LSDB 同步完成', en: 'LSU flooded and acknowledged; LSDB synchronized',
          action: () => {
            sendOspfv3Packet(sim, a, b, 'ospfv3', { 'ospfv3.type': 4 }, new Array(32).fill(0));
            sendOspfv3Packet(sim, b, a, 'ospfv3', { 'ospfv3.type': 4 }, new Array(32).fill(0));
            sendOspfv3Packet(sim, a, b, 'ospfv3', { 'ospfv3.type': 5 }, new Array(20).fill(0));
            sendOspfv3Packet(sim, b, a, 'ospfv3', { 'ospfv3.type': 5 }, new Array(20).fill(0));
            upsertNeighborV3(sim, a, idB, aIface.id, prioB, 'Full', L('邻接进入 Full', 'Adjacency reaches Full'));
            upsertNeighborV3(sim, b, idA, bIface.id, prioA, 'Full', L('邻接进入 Full', 'Adjacency reaches Full'));
            // LSDB entries using OSPFv3 LS type values (RFC 5340 Appendix A.4.2.1)
            for (const [nodeId, rid] of [[a, idA], [b, idB]] as const) {
              const lsaRows: Row[] = [
                {
                  id: `ospf.lsdb:${nodeId}:0x2001:${rid}`,
                  cells: { type: '0x2001 Router-LSA', lsid: rid, advRouter: rid, seq: '0x80000001', age: '0', metric: '10' },
                  meta: { source: L('OSPFv3 Router-LSA', 'OSPFv3 Router-LSA'), rfc: 'RFC 5340 §4.4.3.2' },
                },
                {
                  id: `ospf.lsdb:${nodeId}:0x0008:1`,
                  cells: { type: '0x0008 Link-LSA', lsid: '1', advRouter: rid, seq: '0x80000001', age: '0', metric: '-' },
                  meta: { source: L('OSPFv3 Link-LSA（链路本地泛洪）', 'OSPFv3 Link-LSA (link-local flooding)'), rfc: 'RFC 5340 §4.4.3.8' },
                },
              ];
              for (const row of lsaRows) {
                const t = sim.table(nodeId, 'ospf.lsdb');
                if (t.rows.some((r) => r.id === row.id)) sim.updateTableRow(nodeId, 'ospf.lsdb', row, L('写入 OSPFv3 LSA', 'Install OSPFv3 LSA'), row.meta?.rfc ?? 'RFC 5340');
                else sim.emitTable(nodeId, 'ospf.lsdb', row, L('写入 OSPFv3 LSA', 'Install OSPFv3 LSA'), row.meta?.rfc ?? 'RFC 5340');
              }
            }
            sim.emit('explain.marker', {
              node: a,
              data: { text: L('OSPFv3 使用 16 位 LS Type 编码泛洪范围与功能码：Router-LSA 0x2001、Network-LSA 0x2002、Inter-Area-Prefix 0x2003、Inter-Area-Router 0x2004、AS-External 0x4005、Link-LSA 0x0008、Intra-Area-Prefix 0x2009。', 'OSPFv3 encodes flooding scope and function code in a 16-bit LS Type: Router-LSA 0x2001, Network-LSA 0x2002, Inter-Area-Prefix 0x2003, Inter-Area-Router 0x2004, AS-External 0x4005, Link-LSA 0x0008, Intra-Area-Prefix 0x2009.') },
            });
          },
        },
      ];
      for (const st of steps) {
        sim.at(baseDelay + st.delay, () => {
          emitV3State(sim, a, idB, st.from, st.to, st.zh, st.en);
          emitV3State(sim, b, idA, st.from, st.to, st.zh, st.en);
          st.action();
        });
      }
    }
  },
  'ospf.v3-dr'(sim: Sim, args: any) {
    const routers: string[] = args.routers ?? routerNodesV3(sim);
    electDrV3(sim, routers, !!args.force);
  },
  'ospf.v3-set-priority'(sim: Sim, args: any) {
    const iface = sim.iface(String(args.node), args.iface ? String(args.iface) : undefined);
    if (iface) {
      iface.ospf = { ...(iface.ospf ?? {}), priority: Number(args.priority ?? 1) };
      sim.emit('explain.marker', {
        node: String(args.node), iface: iface.id,
        data: { text: L(`${args.node} ${iface.id} 优先级调整为 ${args.priority}（OSPFv3 非抢占：已有 DR 不因更高优先级而改变）`, `${args.node} ${iface.id} priority set to ${args.priority} (OSPFv3 non-preemptive: existing DR is not replaced by higher priority)`) },
      });
    }
    electDrV3(sim, (args.routers as string[]) ?? routerNodesV3(sim), false);
  },
  'ospf.v3-flood'(sim: Sim, _args: any) {
    runOspfv3Flood(sim);
  },
  'ospf.v3-spf'(sim: Sim, _args: any) {
    runOspfv3Spf(sim);
  },
  'ospf.v3-converge'(sim: Sim, args: any) {
    const linkId = args.link ? String(args.link) : Object.values(sim.state.links).find((l) => !l.up)?.id ?? '';
    if (linkId) convergeV3(sim, linkId);
    else { runOspfv3Flood(sim); runOspfv3Spf(sim); }
  },
};
