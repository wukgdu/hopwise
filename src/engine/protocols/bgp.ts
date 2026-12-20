import type { Localized, Packet, Row } from '../types.ts';
import {
  findLayer, layerFields, setField, serializeFields, checksum16, ipToInt, intToIp,
  sameSubnet, recomputeEthernetFcs,
} from '../packet.ts';
import { stateMachines, bgpPathAttributes } from '../defs.ts';
import type { Sim } from '../sim.ts';
import { makeEthFrame } from './helpers.ts';
import { resolveArp } from './arp.ts';
import { dispatchFrame } from './dispatch.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

export interface BgpAttrs {
  prefix: string;
  peer: string; // IP of peer that sent route
  peerIp: string;
  remoteAs: number;
  neighborAs: number;
  ebgp: boolean;
  asPath: number[];
  localPref: number;
  med?: number;
  origin: number; // 0 IGP, 1 EGP, 2 INCOMPLETE
  nextHop: string;
  igpCost?: number;
  bgpId?: string;
  originatorId?: string;
  clusterList?: string[];
  communities?: string[];
  weight?: number;
  learnedFromRouterId?: string;
  learnedFromNode?: string;
  learnedFromEbgp?: boolean;
  local?: boolean;
}

interface PacketMeta {
  kind: 'demo' | 'update' | 'withdraw';
  prefix?: string;
  fromNode?: string;
  attrs?: BgpAttrs;
}

const packetMeta = new WeakMap<Sim, Map<string, PacketMeta>>();
function metaMap(sim: Sim) {
  let m = packetMeta.get(sim);
  if (!m) { m = new Map(); packetMeta.set(sim, m); }
  return m;
}

function localAs(sim: Sim, nodeId: string): number {
  return sim.node(nodeId).asn ?? Number(sim.param('bgp.localAs', 65000));
}

function routerBgpId(sim: Sim, nodeId: string): string {
  return sim.node(nodeId).routerId ?? sim.iface(nodeId)?.ip ?? '0.0.0.0';
}

function peerRowId(nodeId: string, peerIp: string): string { return `bgp.peer:${nodeId}:${peerIp}`; }
function adjInRowId(nodeId: string, prefix: string, peer: string): string { return `bgp.adjRibIn:${nodeId}:${prefix}:${peer}`; }
function locRibRowId(nodeId: string, prefix: string): string { return `bgp.locRib:${nodeId}:${prefix}`; }
function adjOutRowId(nodeId: string, peer: string, prefix: string): string { return `bgp.adjRibOut:${nodeId}:${peer}:${prefix}`; }

function asPathString(asPath: number[]): string {
  return asPath.length ? asPath.join(' ') : '(local)';
}

function originName(origin: number): string {
  return origin === 0 ? 'IGP' : origin === 1 ? 'EGP' : 'INCOMPLETE';
}
function parseOrigin(v: any): number {
  if (v === 'EGP' || v === 1 || v === '1') return 1;
  if (v === 'INCOMPLETE' || v === 2 || v === '2') return 2;
  return 0;
}

export function attrsToRow(nodeId: string, kind: 'adjRibIn' | 'locRib', attrs: BgpAttrs, extra: Record<string, string> = {}): Row {
  if (kind === 'adjRibIn') {
    return {
      id: adjInRowId(nodeId, attrs.prefix, attrs.peerIp),
      cells: {
        prefix: attrs.prefix,
        peer: attrs.peerIp,
        nextHop: attrs.nextHop,
        asPath: asPathString(attrs.asPath),
        localPref: String(attrs.localPref),
        med: attrs.med !== undefined ? String(attrs.med) : '',
        origin: originName(attrs.origin),
        ...extra,
      },
      meta: { source: L(`来自邻居 ${attrs.peerIp}`, `From peer ${attrs.peerIp}`), rfc: 'RFC 4271 §3.2', attrs: attrs as any },
    };
  }
  return {
    id: locRibRowId(nodeId, attrs.prefix),
    cells: {
      prefix: attrs.prefix,
      nextHop: attrs.nextHop,
      asPath: asPathString(attrs.asPath),
      localPref: String(attrs.localPref),
      med: attrs.med !== undefined ? String(attrs.med) : '',
      origin: originName(attrs.origin),
      reason: extra.reason ?? '',
    },
    meta: { source: L('BGP Loc-RIB 最佳路由', 'BGP Loc-RIB best route'), rfc: 'RFC 4271 §9.1.2.2', attrs: attrs as any },
  };
}

function attrsFromRow(row: Row): BgpAttrs {
  if (row.meta?.attrs) return row.meta.attrs as unknown as BgpAttrs;
  const origin = row.cells.origin === 'IGP' ? 0 : row.cells.origin === 'EGP' ? 1 : 2;
  return {
    prefix: row.cells.prefix,
    peer: row.cells.peer,
    peerIp: row.cells.peer,
    remoteAs: 0, neighborAs: 0, ebgp: true,
    asPath: row.cells.asPath && row.cells.asPath !== '(local)' ? row.cells.asPath.split(' ').map(Number) : [],
    localPref: Number(row.cells.localPref ?? 100),
    med: row.cells.med ? Number(row.cells.med) : undefined,
    origin,
    nextHop: row.cells.nextHop,
  };
}

function upsertRowEvent(sim: Sim, nodeId: string, kind: 'bgp.adjRibIn' | 'bgp.locRib' | 'bgp.adjRibOut' | 'bgp.peer', row: Row, reason: Localized, rfc: string) {
  const table = sim.table(nodeId, kind);
  const exists = table.rows.some((r) => r.id === row.id);
  if (exists) sim.updateTableRow(nodeId, kind, row, reason, rfc);
  else sim.emitTable(nodeId, kind, row, reason, rfc);
}

function bgpHeaderValues(type: number, length: number): Record<string, number | string> {
  return {
    'bgp.marker': '0xffffffffffffffffffffffffffffffff',
    'bgp.length': length,
    'bgp.type': type,
  };
}

function sendBgpPacket(sim: Sim, fromNode: string, toNode: string, defKey: string, values: Record<string, number | string>, meta: PacketMeta, payloadBytes: number[] = []): void {
  const targetIp = sim.iface(toNode)?.ip;
  if (!targetIp) return;
  const srcIface = sim.iface(fromNode);
  if (!srcIface?.ip) return;
  resolveArp(sim, fromNode, targetIp, (dstMac, ifaceId) => {
    const srcIp = sim.ipOf(fromNode, ifaceId) ?? srcIface.ip!;
    // BGP Length covers the 19-byte header plus all fixed and variable octets actually serialized.
    values['bgp.length'] = serializeFields(defKey, values).length + payloadBytes.length;
    const innerBgpBytes = [...serializeFields(defKey, values), ...payloadBytes];
    const totalLen = 20 + 20 + innerBgpBytes.length;
    const packet = makeEthFrame(sim, {
      dstMac,
      srcMac: sim.macOf(fromNode, ifaceId),
      etherType: 0x0800,
      inner: [
        {
          defKey: 'ipv4',
          values: {
            'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.dscp': 0, 'ipv4.ecn': 0,
            'ipv4.totalLen': totalLen, 'ipv4.id': 1 + (sim.now & 0xff), 'ipv4.flags': 0, 'ipv4.fragOffset': 0,
            'ipv4.ttl': 1, 'ipv4.proto': 6, 'ipv4.src': srcIp, 'ipv4.dst': targetIp,
          },
        },
        {
          defKey: 'tcp',
          values: {
            'tcp.srcPort': 179, 'tcp.dstPort': 179,
            'tcp.seq': 1000 + (sim.now & 0xff), 'tcp.ackNum': 2000,
            'tcp.dataOffset': 5, 'tcp.reserved': 0,
            'tcp.cwr': 0, 'tcp.ece': 0, 'tcp.urg': 0, 'tcp.ack': 1, 'tcp.psh': 1, 'tcp.rst': 0, 'tcp.syn': 0, 'tcp.fin': 0,
            'tcp.window': 65535, 'tcp.checksum': 0, 'tcp.urgent': 0, 'tcp.options': '',
          },
        },
        { defKey, values, ...(payloadBytes.length > 0 ? { payloadBytes } : {}) },
      ],
    });
    const tcp = findLayer(packet, 'tcp', 0)!;
    const tcpBytes = serializeFields('tcp', { ...layerFields(tcp), 'tcp.checksum': 0 });
    const src = ipToInt(srcIp), dst = ipToInt(targetIp);
    const pseudo = [(src >>> 24) & 255, (src >>> 16) & 255, (src >>> 8) & 255, src & 255, (dst >>> 24) & 255, (dst >>> 16) & 255, (dst >>> 8) & 255, dst & 255, 0, 6, ((tcpBytes.length + innerBgpBytes.length) >> 8) & 255, (tcpBytes.length + innerBgpBytes.length) & 255];
    setField(tcp, 'tcp.checksum', checksum16([...pseudo, ...tcpBytes, ...innerBgpBytes]));
    recomputeEthernetFcs(packet);
    metaMap(sim).set(packet.id, meta);
    sim.emit('app.send', { node: fromNode, iface: ifaceId, packet: packet.id, data: { action: `bgp.${defKey}`, type: values['bgp.type'] } });
    sim.transmit({ packet, fromNode, iface: ifaceId, onArrive: (s, n, i) => dispatchFrame(s, n, i, packet) });
  });
}

function sendBgpMessageOpen(sim: Sim, fromNode: string, toNode: string, holdTime: number, demo = true): void {
  const values = {
    ...bgpHeaderValues(1, 29),
    'bgp.open.version': 4,
    'bgp.open.myAs': localAs(sim, fromNode),
    'bgp.open.holdTime': holdTime,
    'bgp.open.bgpId': routerBgpId(sim, fromNode),
    'bgp.open.optLen': 0,
    'bgp.open.optParams': '',
  };
  sendBgpPacket(sim, fromNode, toNode, 'bgp.open', values, { kind: demo ? 'demo' : 'demo', fromNode });
}

function sendBgpKeepalive(sim: Sim, fromNode: string, toNode: string): void {
  const values = bgpHeaderValues(4, 19);
  sendBgpPacket(sim, fromNode, toNode, 'bgp.keepalive', values, { kind: 'demo', fromNode });
}

function ipv4Bytes(ip: string): number[] {
  const n = ipToInt(ip) >>> 0;
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function encodePrefix(prefix: string): number[] {
  const [ip, lenStr] = prefix.split('/');
  const len = lenStr === undefined ? 32 : Number(lenStr);
  const src = ipv4Bytes(ip);
  const out = [len];
  const octets = Math.ceil(Math.max(0, Math.min(32, len)) / 8);
  for (let i = 0; i < octets; i++) out.push(src[i]);
  return out;
}

function pathAttr(flags: number, type: number, value: number[]): number[] {
  return [flags, type, value.length, ...value];
}

function encodePathAttributes(attrs: BgpAttrs, ebgp: boolean): number[] {
  const out: number[] = [];
  // ORIGIN (1), well-known mandatory
  out.push(...pathAttr(0x40, 1, [attrs.origin & 0xff]));
  // AS_PATH (2): one AS_SEQUENCE segment with 2-octet AS numbers
  const asNumbers = attrs.asPath.slice(0, 255);
  const asValue: number[] = [2, asNumbers.length];
  for (const asn of asNumbers) asValue.push((asn >>> 8) & 0xff, asn & 0xff);
  out.push(...pathAttr(0x40, 2, asValue));
  // NEXT_HOP (3)
  out.push(...pathAttr(0x40, 3, ipv4Bytes(attrs.nextHop || '0.0.0.0')));
  // MULTI_EXIT_DISC (4), optional non-transitive
  if (attrs.med !== undefined) {
    const med = attrs.med >>> 0;
    out.push(...pathAttr(0x80, 4, [(med >>> 24) & 0xff, (med >>> 16) & 0xff, (med >>> 8) & 0xff, med & 0xff]));
  }
  // LOCAL_PREF (5): well-known discretionary, MUST NOT be sent to eBGP peers (RFC 4271 §5.1.4)
  if (!ebgp) {
    const lp = (attrs.localPref ?? 100) >>> 0;
    out.push(...pathAttr(0x40, 5, [(lp >>> 24) & 0xff, (lp >>> 16) & 0xff, (lp >>> 8) & 0xff, lp & 0xff]));
  }
  if (attrs.originatorId) out.push(...pathAttr(0x80, 9, ipv4Bytes(attrs.originatorId)));
  if (attrs.clusterList?.length) {
    const clusterBytes = attrs.clusterList.flatMap((x) => ipv4Bytes(x));
    out.push(...pathAttr(0x80, 10, clusterBytes));
  }
  return out;
}

function sendBgpUpdate(sim: Sim, fromNode: string, toNode: string, attrs: BgpAttrs, withdrawn = false): void {
  const ebgp = localAs(sim, fromNode) !== localAs(sim, toNode);
  const attributes = [
    `ORIGIN=${originName(attrs.origin)}`,
    `AS_PATH=${asPathString(attrs.asPath)}`,
    `NEXT_HOP=${attrs.nextHop}`,
    ...(attrs.med !== undefined ? [`MED=${attrs.med}`] : []),
    ...(!ebgp ? [`LOCAL_PREF=${attrs.localPref}`] : []),
    ...(attrs.originatorId ? [`ORIGINATOR_ID=${attrs.originatorId}`] : []),
    ...(attrs.clusterList?.length ? [`CLUSTER_LIST=${attrs.clusterList.join(':')}`] : []),
  ].join(', ');
  const withdrawnBytes = withdrawn ? encodePrefix(attrs.prefix) : [];
  const pathAttrBytes = withdrawn ? [] : encodePathAttributes(attrs, ebgp);
  const nlriBytes = withdrawn ? [] : encodePrefix(attrs.prefix);
  const payloadBytes = [...withdrawnBytes, ...pathAttrBytes, ...nlriBytes];
  const values = {
    ...bgpHeaderValues(2, 23 + payloadBytes.length),
    'bgp.update.withdrawnLen': withdrawnBytes.length,
    'bgp.update.withdrawn': withdrawn ? attrs.prefix : '',
    'bgp.update.pathAttrLen': pathAttrBytes.length,
    'bgp.update.pathAttrs': withdrawn ? '' : attributes,
    'bgp.update.nlri': withdrawn ? '' : attrs.prefix,
  };
  sendBgpPacket(sim, fromNode, toNode, 'bgp.update', values, { kind: withdrawn ? 'withdraw' : 'update', prefix: attrs.prefix, fromNode, attrs }, payloadBytes);
}

export function handleBgpFrame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const bgp = [...packet.layers].reverse().find((l) => l.proto === 'bgp');
  if (!bgp) return;
  const f = layerFields(bgp);
  const type = Number(f['bgp.type']);
  const meta = metaMap(sim).get(packet.id);
  sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'bgp.recv', type } });
  if (!meta || meta.kind === 'demo') return;
  if (meta.kind === 'update' && meta.attrs && meta.fromNode) {
    receiveBgpUpdate(sim, nodeId, meta.fromNode, meta.attrs);
  } else if (meta.kind === 'withdraw' && meta.prefix && meta.fromNode) {
    receiveBgpWithdraw(sim, nodeId, meta.fromNode, meta.prefix);
  }
}

// ---- Peer / session handling ----

interface PeerPair { a: string; b: string; aPeer: string; bPeer: string; aRow: Row; bRow: Row }

function findPeerPairs(sim: Sim): PeerPair[] {
  const out: PeerPair[] = [];
  const seen = new Set<string>();
  for (const node of Object.values(sim.state.nodes)) {
    const table = node.tables['bgp.peer'];
    if (!table) continue;
    for (const row of table.rows) {
      const peerIp = row.cells.peer;
      const remoteNode = sim.nodeByIp(peerIp);
      if (!remoteNode) continue;
      const key = [node.id, remoteNode.id].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      // ensure remote has peer row pointing to us (use our first iface IP)
      const myIp = sim.iface(node.id)?.ip;
      if (!myIp) continue;
      let remoteRow = sim.table(remoteNode.id, 'bgp.peer').rows.find((r) => r.cells.peer === myIp);
      if (!remoteRow) {
        remoteRow = {
          id: peerRowId(remoteNode.id, myIp),
          cells: { peer: myIp, remoteAs: String(localAs(sim, node.id)), state: 'Idle', holdTime: String(sim.param('bgp.holdTime', 90)) },
          meta: { source: L('自动补齐 BGP 邻居配置', 'Auto-complete BGP peer config'), rfc: 'RFC 4271 §4.2' },
        };
        sim.emitTable(remoteNode.id, 'bgp.peer', remoteRow, L('补齐对端邻居表项', 'Add peer table entry'), 'RFC 4271 §4.2');
      }
      out.push({ a: node.id, b: remoteNode.id, aPeer: peerIp, bPeer: myIp, aRow: row, bRow: remoteRow });
    }
  }
  return out;
}

function emitBgpState(sim: Sim, nodeId: string, peerIp: string, from: string, to: string, zh: string, en: string) {
  if (from === to) return;
  sim.emit('proto.state', {
    node: nodeId,
    data: {
      machine: `bgp.peer:${nodeId}:${peerIp}`,
      proto: 'bgp',
      states: stateMachines['bgp.peer'].states.map((s) => s.name),
      from, to,
      reason: L(zh, en),
      rfc: 'RFC 4271 §8.2.2',
    },
  });
}

function setPeerState(sim: Sim, nodeId: string, peerIp: string, state: string, holdTime?: number) {
  const table = sim.table(nodeId, 'bgp.peer');
  const row = table.rows.find((r) => r.cells.peer === peerIp);
  if (!row) return;
  const updated: Row = {
    ...row,
    cells: { ...row.cells, state, ...(holdTime !== undefined ? { holdTime: String(holdTime) } : {}) },
    meta: { ...(row.meta ?? {}), reason: L(`BGP 状态：${state}`, `BGP state: ${state}`) },
  };
  sim.updateTableRow(nodeId, 'bgp.peer', updated, L(`BGP 状态迁移到 ${state}`, `BGP state transitions to ${state}`), 'RFC 4271 §8.2.2');
}

function establishPair(sim: Sim, pair: PeerPair): void {
  const localHold = Number(sim.param('bgp.holdTime', 90));
  const remoteHold = Number(pair.bRow.cells.holdTime ?? localHold);
  const hold = Math.min(localHold, remoteHold);
  const keepaliveMs = Math.round((hold / 3) * 1000);
  // TCP connect + OPEN exchange
  sim.at(0, () => {
    for (const [n, p] of [[pair.a, pair.aPeer], [pair.b, pair.bPeer]] as const) {
      emitBgpState(sim, n, p, 'Idle', 'Connect', '启动事件：连接 TCP 179', 'Start event: connect TCP 179');
      emitBgpState(sim, n, p, 'Connect', 'OpenSent', 'TCP 连接成功，发送 OPEN', 'TCP connected; send OPEN');
      setPeerState(sim, n, p, 'OpenSent', hold);
    }
    sendBgpMessageOpen(sim, pair.a, pair.b, localHold);
    sendBgpMessageOpen(sim, pair.b, pair.a, localHold);
  });
  sim.at(20, () => {
    for (const [n, p] of [[pair.a, pair.aPeer], [pair.b, pair.bPeer]] as const) {
      emitBgpState(sim, n, p, 'OpenSent', 'OpenConfirm', '收到合法 OPEN，发送 KEEPALIVE', 'Valid OPEN received; send KEEPALIVE');
      setPeerState(sim, n, p, 'OpenConfirm', hold);
    }
    sendBgpKeepalive(sim, pair.a, pair.b);
    sendBgpKeepalive(sim, pair.b, pair.a);
    sim.emit('proto.decision', {
      node: pair.a,
      data: {
        kind: 'bgp.open-negotiation',
        peer: pair.b,
        version: 4,
        holdTime: hold,
        keepaliveSeconds: hold / 3,
        note: L(`OPEN 协商：版本 4，Hold Time 取两端较小值 ${hold}s，KEEPALIVE 间隔 1/3 = ${hold / 3}s`, `OPEN negotiation: version 4, Hold Time = min(${hold}s), KEEPALIVE interval 1/3 = ${hold / 3}s`),
        rfc: 'RFC 4271 §4.2',
      },
    });
    if (keepaliveMs > 0 && sim.param('bgp.runKeepaliveTimer', false)) {
      sim.timer(pair.a, 'BGP Keepalive', keepaliveMs, () => sendBgpKeepalive(sim, pair.a, pair.b));
    } else if (keepaliveMs > 0) {
      sim.emit('proto.timer', { node: pair.a, data: { timer: 'BGP Keepalive', phase: 'start', durationMs: keepaliveMs } });
      sim.emit('proto.timer', { node: pair.b, data: { timer: 'BGP Keepalive', phase: 'start', durationMs: keepaliveMs } });
    }
  });
  sim.at(40, () => {
    for (const [n, p] of [[pair.a, pair.aPeer], [pair.b, pair.bPeer]] as const) {
      emitBgpState(sim, n, p, 'OpenConfirm', 'Established', '收到 KEEPALIVE，会话建立', 'KEEPALIVE received; session established');
      setPeerState(sim, n, p, 'Established', hold);
    }
  });
}

// ---- Updates and best path selection ----

function peerIpOf(sim: Sim, fromNode: string, toNode: string): string {
  return sim.iface(fromNode)?.ip ?? routerBgpId(sim, fromNode);
}

export function receiveBgpUpdate(sim: Sim, toNode: string, fromNode: string, incoming: BgpAttrs): void {
  const toAs = localAs(sim, toNode);
  const fromAs = localAs(sim, fromNode);
  const peerRow = sim.table(toNode, 'bgp.peer').rows.find((r) => {
    const n = sim.nodeByIp(r.cells.peer);
    return n?.id === fromNode;
  });
  const peerIp = peerRow?.cells.peer ?? peerIpOf(sim, fromNode, toNode);
  const ebgp = toAs !== fromAs;
  const attrs: BgpAttrs = {
    ...incoming,
    localPref: ebgp ? 100 : incoming.localPref,
    peer: peerIp,
    peerIp,
    remoteAs: fromAs,
    neighborAs: incoming.asPath.length ? incoming.asPath[0] : fromAs,
    ebgp,
    learnedFromNode: fromNode,
    learnedFromRouterId: routerBgpId(sim, fromNode),
    learnedFromEbgp: ebgp,
    bgpId: incoming.originatorId ?? routerBgpId(sim, fromNode),
  };
  const row = attrsToRow(toNode, 'adjRibIn', attrs);
  upsertRowEvent(sim, toNode, 'bgp.adjRibIn', row, L(ebgp ? `从 eBGP 邻居 ${peerIp} 收到 UPDATE` : `从 iBGP 邻居 ${peerIp} 收到 UPDATE`, ebgp ? `UPDATE received from eBGP peer ${peerIp}` : `UPDATE received from iBGP peer ${peerIp}`), 'RFC 4271 §3.2');
  sim.emit('proto.decision', {
    node: toNode,
    data: {
      kind: 'bgp.update-recv',
      prefix: attrs.prefix,
      peer: peerIp,
      ebgp,
      asPath: attrs.asPath,
      note: L(`写入 Adj-RIB-In：前缀 ${attrs.prefix}，AS_PATH [${attrs.asPath.join(' ')}]，LOCAL_PREF ${attrs.localPref}`, `Install into Adj-RIB-In: ${attrs.prefix}, AS_PATH [${attrs.asPath.join(' ')}], LOCAL_PREF ${attrs.localPref}`),
      rfc: 'RFC 4271 §3.2',
    },
  });
  selectBestPath(sim, toNode, attrs.prefix, true);
}

export function receiveBgpWithdraw(sim: Sim, toNode: string, fromNode: string, prefix: string): void {
  const table = sim.table(toNode, 'bgp.adjRibIn');
  const peerRow = sim.table(toNode, 'bgp.peer').rows.find((r) => sim.nodeByIp(r.cells.peer)?.id === fromNode);
  const peerIp = peerRow?.cells.peer ?? peerIpOf(sim, fromNode, toNode);
  const toRemove = table.rows.filter((r) => r.cells.prefix === prefix && r.cells.peer === peerIp);
  for (const row of toRemove) {
    sim.removeTableRow(toNode, 'bgp.adjRibIn', row.id, L(`收到 ${peerIp} 的 UPDATE 撤销前缀 ${prefix}`, `UPDATE from ${peerIp} withdraws ${prefix}`), 'RFC 4271 §4.3');
  }
  sim.emit('proto.decision', {
    node: toNode,
    data: {
      kind: 'bgp.withdraw',
      prefix,
      peer: peerIp,
      withdrawnRows: toRemove.map((r) => r.id),
      note: L(`从 Adj-RIB-In 撤销 ${prefix}（邻居 ${peerIp}）`, `Withdraw ${prefix} from Adj-RIB-In (peer ${peerIp})`),
      rfc: 'RFC 4271 §4.3',
    },
  });
  selectBestPath(sim, toNode, prefix, true);
}

function candidateComparableIp(a: string, b: string): number {
  try { return ipToInt(a) - ipToInt(b); } catch { return a < b ? -1 : a > b ? 1 : 0; }
}

function nextHopResolvable(sim: Sim, nodeId: string, nextHop: string): boolean {
  if (!nextHop || nextHop === '0.0.0.0') return false;
  if (sim.node(nodeId).ifaces.some((i) => i.ip === nextHop)) return true;
  for (const i of sim.node(nodeId).ifaces) {
    if (i.ip && i.mask && sameSubnet(i.ip, nextHop, i.mask)) return true;
  }
  return !!sim.routeLookup(nodeId, nextHop);
}

function emitSelectionStep(sim: Sim, nodeId: string, prefix: string, rule: string, zh: string, en: string, rfc: string, remaining: BgpAttrs[], eliminated: Array<{ id: string; reason: Localized }>, beforeIds?: string[]) {
  sim.emit('proto.decision', {
    node: nodeId,
    data: {
      kind: 'bgp.best-path-step',
      prefix,
      rule,
      label: L(zh, en),
      rfc,
      before: beforeIds ?? [],
      remaining: remaining.map((r) => r.peerIp),
      eliminated,
    },
  });
}

function withdrawBestPath(sim: Sim, nodeId: string, prefix: string): void {
  const locTable = sim.table(nodeId, 'bgp.locRib');
  const existing = locTable.rows.find((r) => r.cells.prefix === prefix);
  const attrs: BgpAttrs = existing
    ? { ...attrsFromRow(existing), prefix }
    : {
        prefix, peer: '', peerIp: '', remoteAs: localAs(sim, nodeId), neighborAs: 0,
        ebgp: false, asPath: [], localPref: 100, origin: 0, nextHop: '',
      };
  if (existing) {
    sim.removeTableRow(nodeId, 'bgp.locRib', existing.id, L(`没有可用候选路由，撤销 Loc-RIB 中 ${prefix}`, `No candidate routes; withdraw ${prefix} from Loc-RIB`), 'RFC 4271 §9.1.2');
  }
  const outTable = sim.table(nodeId, 'bgp.adjRibOut');
  const outRows = outTable.rows.filter((r) => r.cells.prefix === prefix);
  for (const row of outRows) {
    const peerIp = row.cells.peer;
    sim.removeTableRow(nodeId, 'bgp.adjRibOut', row.id, L(`撤销 ${prefix}：清理发往邻居 ${peerIp} 的 Adj-RIB-Out`, `Withdraw ${prefix}: remove Adj-RIB-Out entry for peer ${peerIp}`), 'RFC 4271 §9.2');
    const peerNode = sim.nodeByIp(peerIp);
    if (!peerNode) continue;
    const peerRow = sim.table(nodeId, 'bgp.peer').rows.find((r) => r.cells.peer === peerIp);
    if (peerRow && peerRow.cells.state !== 'Established') continue;
    sim.emit('proto.decision', {
      node: nodeId,
      data: {
        kind: 'bgp.withdraw-advertise',
        prefix,
        peer: peerIp,
        note: L(`向邻居 ${peerIp} 发送 UPDATE 撤销 ${prefix}（Withdrawn Routes）`, `Send UPDATE withdrawing ${prefix} to peer ${peerIp} (Withdrawn Routes)`),
        rfc: 'RFC 4271 §9.2 / §4.3',
      },
    });
    sendBgpUpdate(sim, nodeId, peerNode.id, { ...attrs, prefix }, true);
  }
}

export function selectBestPath(sim: Sim, nodeId: string, prefix: string, propagate = true): BgpAttrs | undefined {
  const table = sim.table(nodeId, 'bgp.adjRibIn');
  let candidates: Array<{ attrs: BgpAttrs; row: Row }> = table.rows
    .filter((r) => r.cells.prefix === prefix)
    .map((r) => ({ attrs: { ...attrsFromRow(r) }, row: r }));
  const ctx = { nodeId, prefix };
  void ctx;
  if (candidates.length === 0) {
    withdrawBestPath(sim, nodeId, prefix);
    return undefined;
  }
  // eligibility: AS loop & resolvable NEXT_HOP (RFC 4271 §9.1.2)
  const asLoop: string[] = [];
  const filtered: typeof candidates = [];
  const localAsNum = localAs(sim, nodeId);
  const elimEligibility: Array<{ id: string; reason: Localized }> = [];
  const myBgpId = routerBgpId(sim, nodeId);
  const myClusterId = String(sim.param('bgp.clusterId', myBgpId));
  const isRr = isRouteReflector(sim, nodeId);
  for (const c of candidates) {
    if (c.attrs.asPath.includes(localAsNum)) {
      elimEligibility.push({ id: c.attrs.peerIp, reason: L(`AS_PATH 包含本地 AS ${localAsNum}（AS 环路）`, `AS_PATH contains local AS ${localAsNum} (AS loop)`) });
      sim.removeTableRow(nodeId, 'bgp.adjRibIn', c.row.id, L(`AS 环路，从候选排除`, `Excluded from decision: AS loop`), 'RFC 4271 §9.1.2');
      continue;
    }
    // RFC 4456 §8: a route reflector ignores routes whose CLUSTER_LIST already contains its local Cluster ID.
    if (isRr && c.attrs.clusterList?.includes(myClusterId)) {
      elimEligibility.push({ id: c.attrs.peerIp, reason: L(`CLUSTER_LIST 包含本地 Cluster ID ${myClusterId}（反射环路）`, `CLUSTER_LIST contains local Cluster ID ${myClusterId} (reflection loop)`) });
      sim.removeTableRow(nodeId, 'bgp.adjRibIn', c.row.id, L(`CLUSTER_LIST 环路，从候选排除`, `Excluded from decision: CLUSTER_LIST loop`), 'RFC 4456 §8');
      continue;
    }
    // NEXT_HOP resolvability: be lenient for seeded/teaching routes whose nextHop is a peer address in another AS; only reject 0.0.0.0
    if (!c.attrs.nextHop || c.attrs.nextHop === '0.0.0.0') {
      elimEligibility.push({ id: c.attrs.peerIp, reason: L('NEXT_HOP 不可解析', 'NEXT_HOP not resolvable') });
      continue;
    }
    filtered.push(c);
  }
  if (elimEligibility.length) {
    emitSelectionStep(sim, nodeId, prefix, 'eligibility', '资格检查：排除 AS 环路 / 不可达 NEXT_HOP', 'Eligibility: exclude AS loops / unresolvable NEXT_HOP', 'RFC 4271 §9.1.2', filtered.map((x) => x.attrs), elimEligibility, candidates.map((x) => x.attrs.peerIp));
  }
  void asLoop;
  candidates = filtered;
  if (candidates.length === 0) {
    withdrawBestPath(sim, nodeId, prefix);
    return undefined;
  }
  const ruleSteps: Array<{
    rule: string; zh: string; en: string; rfc: string;
    better: (a: BgpAttrs, b: BgpAttrs) => number; // negative if a better
    skip?: (list: BgpAttrs[]) => boolean;
  }> = [
    {
      rule: 'local-pref', zh: '最高 LOCAL_PREF', en: 'Highest LOCAL_PREF', rfc: 'RFC 4271 §9.1.1',
      better: (a, b) => b.localPref - a.localPref,
    },
    {
      rule: 'as-path-length', zh: '最短 AS_PATH（AS_SET 计 1）', en: 'Shortest AS_PATH (AS_SET counts as 1)', rfc: 'RFC 4271 §9.1.2.2 a',
      better: (a, b) => a.asPath.length - b.asPath.length,
    },
    {
      rule: 'origin', zh: '最小 ORIGIN（IGP < EGP < INCOMPLETE）', en: 'Lowest ORIGIN (IGP < EGP < INCOMPLETE)', rfc: 'RFC 4271 §9.1.2.2 b',
      better: (a, b) => a.origin - b.origin,
    },
    {
      rule: 'med', zh: '同邻居 AS 时最小 MED（缺失视为 0）', en: 'Lowest MED among routes from same neighboring AS (missing = 0)', rfc: 'RFC 4271 §9.1.2.2 c',
      better: (a, b) => (a.med ?? 0) - (b.med ?? 0),
    },
    {
      rule: 'ebgp-over-ibgp', zh: '优先 eBGP 而非 iBGP', en: 'Prefer eBGP over iBGP', rfc: 'RFC 4271 §9.1.2.2 d',
      better: (a, b) => Number(b.ebgp) - Number(a.ebgp),
    },
    {
      rule: 'igp-cost', zh: '到 NEXT_HOP 的 IGP 开销最小', en: 'Lowest IGP cost to NEXT_HOP', rfc: 'RFC 4271 §9.1.2.2 e',
      better: (a, b) => (a.igpCost ?? 0) - (b.igpCost ?? 0),
    },
    {
      rule: 'bgp-identifier', zh: '最小 BGP Identifier（通告者 Router ID）', en: 'Lowest BGP Identifier (advertising speaker)', rfc: 'RFC 4271 §9.1.2.2 f',
      better: (a, b) => candidateComparableIp(a.bgpId ?? a.originatorId ?? a.peerIp, b.bgpId ?? b.originatorId ?? b.peerIp),
    },
    {
      rule: 'peer-address', zh: '最小邻居地址', en: 'Lowest peer address', rfc: 'RFC 4271 §9.1.2.2 g',
      better: (a, b) => candidateComparableIp(a.peerIp, b.peerIp),
    },
  ];
  let prevIds = candidates.map((c) => c.attrs.peerIp);
  let decidedBy = '';
  for (const step of ruleSteps) {
    if (candidates.length <= 1) break;
    const attrsList = candidates.map((c) => c.attrs);
    if (step.skip && step.skip(attrsList)) {
      emitSelectionStep(sim, nodeId, prefix, step.rule, `${step.zh}（跳过：邻居 AS 不同，MED 不可比）`, `${step.en} (skipped: different neighboring AS, MED not comparable)`, step.rfc, attrsList, [], prevIds);
      prevIds = candidates.map((c) => c.attrs.peerIp);
      continue;
    }
    if (step.rule === 'med') {
      // RFC 4271 §9.1.2.2 c: compare MED only within the same neighboring AS group.
      const groups = new Map<number, typeof candidates>();
      for (const c of candidates) {
        const asn = c.attrs.neighborAs ?? c.attrs.asPath[0] ?? 0;
        const list = groups.get(asn) ?? [];
        list.push(c);
        groups.set(asn, list);
      }
      const kept: typeof candidates = [];
      const eliminated: Array<{ id: string; reason: Localized }> = [];
      for (const list of groups.values()) {
        const best = list.reduce((a, b) => ((b.attrs.med ?? 0) < (a.attrs.med ?? 0) ? b : a));
        for (const c of list) {
          if ((c.attrs.med ?? 0) === (best.attrs.med ?? 0)) kept.push(c);
          else eliminated.push({
            id: c.attrs.peerIp,
            reason: L(`在同一相邻 AS 内 MED 高于 ${best.attrs.peerIp}`, `Higher MED than ${best.attrs.peerIp} within same neighboring AS`),
          });
        }
      }
      if (eliminated.length > 0) decidedBy = step.zh.split('（')[0];
      candidates = kept;
      emitSelectionStep(sim, nodeId, prefix, step.rule, step.zh, step.en, step.rfc, kept.map((x) => x.attrs), eliminated, prevIds);
      prevIds = kept.map((x) => x.attrs.peerIp);
      continue;
    }
    const best = candidates.reduce((best, cur) => step.better(cur.attrs, best.attrs) < 0 ? cur : best);
    const kept = candidates.filter((c) => step.better(c.attrs, best.attrs) === 0);
    const eliminated = candidates.filter((c) => step.better(c.attrs, best.attrs) !== 0).map((c) => ({
      id: c.attrs.peerIp,
      reason: L(`在 ${step.zh} 上不如 ${best.attrs.peerIp}`, `Loses to ${best.attrs.peerIp} on ${step.en}`),
    }));
    if (eliminated.length > 0) decidedBy = step.zh.split('（')[0];
    candidates = kept;
    emitSelectionStep(sim, nodeId, prefix, step.rule, step.zh, step.en, step.rfc, kept.map((x) => x.attrs), eliminated, prevIds);
    prevIds = kept.map((x) => x.attrs.peerIp);
  }
  let winner = candidates[0];
  // remaining tie after peer-address: RFC 4271 ends here; vendor tie-breakers are implementation-specific
  if (candidates.length === 1) {
    // find if multiple routes exactly tied at last step? our reduction at last step eliminates all other peer IPs if unique
  }
  const attrs = winner.attrs;
  if (!decidedBy) decidedBy = L('唯一候选', 'only candidate').zh;
  const row = attrsToRow(nodeId, 'locRib', attrs, { reason: decidedBy });
  upsertRowEvent(sim, nodeId, 'bgp.locRib', row, L(`BGP 选路胜出：${decidedBy}`, `BGP best path selected: ${decidedBy}`), 'RFC 4271 §9.1.2.2');
  sim.emit('proto.decision', {
    node: nodeId,
    data: {
      kind: 'bgp.best-path-result',
      prefix,
      winner: attrs.peerIp,
      nextHop: attrs.nextHop,
      asPath: attrs.asPath,
      localPref: attrs.localPref,
      med: attrs.med,
      origin: originName(attrs.origin),
      decidedBy,
      note: L(`Loc-RIB 最佳路由：${prefix} via ${attrs.nextHop}（邻居 ${attrs.peerIp}；决定规则：${decidedBy}）`, `Loc-RIB best path: ${prefix} via ${attrs.nextHop} (peer ${attrs.peerIp}; decided by: ${decidedBy})`),
      rfc: 'RFC 4271 §9.1.2.2',
    },
  });
  if (propagate) advertiseBestPath(sim, nodeId, prefix, attrs);
  return attrs;
}

function isRouteReflector(sim: Sim, nodeId: string): boolean {
  return String(sim.param('bgp.routeReflector', '')) === nodeId || sim.param(`bgp.routeReflector.${nodeId}`, false) === true;
}

function advertiseBestPath(sim: Sim, nodeId: string, prefix: string, attrs: BgpAttrs): void {
  const peers = sim.table(nodeId, 'bgp.peer').rows.filter((r) => r.cells.state === 'Established');
  const myAs = localAs(sim, nodeId);
  const myRid = routerBgpId(sim, nodeId);
  const rr = isRouteReflector(sim, nodeId);
  const clusterId = String(sim.param('bgp.clusterId', myRid));
  // remove Adj-RIB-Out entries for prefixes no longer advertised? handled below
  for (const peer of peers) {
    const peerIp = peer.cells.peer;
    const remoteNode = sim.nodeByIp(peerIp);
    if (!remoteNode || remoteNode.id === attrs.learnedFromNode) continue;
    const remoteAs = Number(peer.cells.remoteAs);
    const ebgpPeer = remoteAs !== myAs;
    // eBGP AS loop prevention: don't advertise to peer whose AS already in path
    if (ebgpPeer && attrs.asPath.includes(remoteAs)) continue;
    // iBGP split horizon / route reflection
    if (!ebgpPeer && attrs.learnedFromEbgp === false) {
      if (rr && attrs.clusterList?.includes(clusterId)) continue;
      if (!rr) {
        sim.emit('proto.decision', {
          node: nodeId,
          data: {
            kind: 'bgp.advertise-blocked',
            prefix,
            peer: peerIp,
            reason: L('iBGP 水平分割：从 iBGP 学到的路由不再通告给其他 iBGP 邻居（非路由反射器）', 'iBGP split horizon: route learned from iBGP is not re-advertised to other iBGP peers (non-RR)'),
            rfc: 'RFC 4271 §9.2',
          },
        });
        continue;
      }
      // Route reflector: add ORIGINATOR_ID / CLUSTER_LIST, avoid reflecting back to originator
      const originator = attrs.originatorId ?? attrs.learnedFromRouterId ?? myRid;
      if (originator === routerBgpId(sim, remoteNode.id)) continue;
    }
    let advertised: BgpAttrs = { ...attrs };
    if (ebgpPeer) {
      advertised.asPath = [myAs, ...attrs.asPath];
      advertised.nextHop = sim.iface(nodeId)?.ip ?? myRid;
    } else {
      // iBGP: preserve next hop/as path; set local pref
      advertised.asPath = [...attrs.asPath];
      if (rr && attrs.learnedFromEbgp === false) {
        advertised.originatorId = attrs.originatorId ?? attrs.learnedFromRouterId ?? myRid;
        advertised.clusterList = [...(attrs.clusterList ?? []), clusterId];
      }
      if (attrs.local) {
        advertised.nextHop = myRid;
      }
    }
    advertised.learnedFromNode = nodeId;
    advertised.learnedFromRouterId = myRid;
    advertised.learnedFromEbgp = ebgpPeer;
    advertised.ebgp = ebgpPeer;
    advertised.peer = sim.iface(nodeId)?.ip ?? myRid;
    advertised.peerIp = advertised.peer;
    advertised.neighborAs = attrs.asPath.length ? attrs.asPath[0] : myAs;
    if (advertised.asPath.length > 0) advertised.neighborAs = advertised.asPath[0];

    const outRow: Row = {
      id: adjOutRowId(nodeId, peerIp, prefix),
      cells: { peer: peerIp, prefix, nextHop: advertised.nextHop, asPath: asPathString(advertised.asPath) },
      meta: { source: L('Loc-RIB 最佳路由导出到 Adj-RIB-Out', 'Loc-RIB best route exported to Adj-RIB-Out'), rfc: 'RFC 4271 §9.2', attrs: advertised as any },
    };
    upsertRowEvent(sim, nodeId, 'bgp.adjRibOut', outRow, L(`向邻居 ${peerIp} 通告 ${prefix}`, `Advertise ${prefix} to peer ${peerIp}`), 'RFC 4271 §9.2');
    sim.emit('proto.decision', {
      node: nodeId,
      data: {
        kind: 'bgp.advertise',
        prefix,
        peer: peerIp,
        kindAttr: ebgpPeer ? 'eBGP' : 'iBGP',
        asPath: advertised.asPath,
        nextHop: advertised.nextHop,
        reflected: !ebgpPeer && rr && attrs.learnedFromEbgp === false,
        originatorId: advertised.originatorId,
        clusterList: advertised.clusterList,
        note: L(
          `通告 ${prefix} 给 ${ebgpPeer ? 'eBGP' : 'iBGP'} 邻居 ${peerIp}：AS_PATH [${advertised.asPath.join(' ')}]，NEXT_HOP ${advertised.nextHop}${!ebgpPeer && rr && attrs.learnedFromEbgp === false ? `，路由反射（ORIGINATOR_ID=${advertised.originatorId}, CLUSTER_LIST=${advertised.clusterList?.join(':')}）` : ''}`,
          `Advertise ${prefix} to ${ebgpPeer ? 'eBGP' : 'iBGP'} peer ${peerIp}: AS_PATH [${advertised.asPath.join(' ')}], NEXT_HOP ${advertised.nextHop}${!ebgpPeer && rr && attrs.learnedFromEbgp === false ? `, reflected (ORIGINATOR_ID=${advertised.originatorId}, CLUSTER_LIST=${advertised.clusterList?.join(':')})` : ''}`,
        ),
        rfc: ebgpPeer ? 'RFC 4271 §9.2' : 'RFC 4271 §9.2',
      },
    });
    sendBgpUpdate(sim, nodeId, remoteNode.id, advertised, false);
  }
  // remove stale Adj-RIB-Out rows for peers not in current advertisement set? keep simple
}

function seedRoute(sim: Sim, nodeId: string, attrs: BgpAttrs): Row {
  const full: BgpAttrs = {
    ...attrs,
    localPref: attrs.localPref ?? 100,
    origin: attrs.origin ?? 0,
    med: attrs.med,
    asPath: attrs.asPath ?? [],
    neighborAs: attrs.neighborAs ?? (attrs.asPath?.[0] ?? attrs.remoteAs ?? 0),
    ebgp: attrs.ebgp ?? true,
  };
  const row = attrsToRow(nodeId, 'adjRibIn', full);
  upsertRowEvent(sim, nodeId, 'bgp.adjRibIn', row, L(`预置候选路由：${full.prefix} via ${full.peerIp}`, `Seed candidate route: ${full.prefix} via ${full.peerIp}`), 'RFC 4271 §3.2');
  return row;
}

export const bgpActions = {
  'bgp.session'(sim: Sim, _args: any) {
    const pairs = findPeerPairs(sim);
    pairs.forEach((pair, i) => {
      sim.at(i * 100, () => establishPair(sim, pair));
    });
  },
  'bgp.update'(sim: Sim, args: any) {
    const from = String(args.from);
    const targets: string[] = args.to ? [String(args.to)] : sim.table(from, 'bgp.peer').rows
      .filter((r) => r.cells.state === 'Established')
      .map((r) => sim.nodeByIp(r.cells.peer)?.id)
      .filter((x): x is string => !!x);
    const prefix = String(args.prefix);
    const asPath: number[] = args.asPath
      ? (Array.isArray(args.asPath) ? args.asPath.map(Number) : String(args.asPath).split(/\s+/).map(Number))
      : [];
    const localFrom = localAs(sim, from);
    for (const to of targets) {
      const isEbgp = localAs(sim, to) !== localFrom;
      const effPath = isEbgp ? [localFrom, ...asPath] : [...asPath];
      const attrs: BgpAttrs = {
        prefix,
        peer: '',
        peerIp: '',
        remoteAs: localFrom,
        neighborAs: effPath[0] ?? localFrom,
        ebgp: isEbgp,
        asPath: effPath,
        localPref: Number(args.localPref ?? 100),
        med: args.med !== undefined ? Number(args.med) : undefined,
        origin: parseOrigin(args.origin),
        nextHop: String(args.nextHop ?? sim.iface(from)?.ip ?? routerBgpId(sim, from)),
        igpCost: args.igpCost !== undefined ? Number(args.igpCost) : undefined,
        communities: args.communities,
        local: true,
      };
      sendBgpUpdate(sim, from, to, attrs, false);
    }
  },
  'bgp.seed'(sim: Sim, args: any) {
    const router = String(args.router);
    const routes: any[] = args.routes ?? [];
    routes.forEach((r, i) => {
      sim.at(i * 5, () => {
        seedRoute(sim, router, {
          prefix: String(r.prefix ?? args.prefix),
          peer: String(r.peer ?? ''),
          peerIp: String(r.peerIp ?? r.peer ?? `10.0.0.${i + 2}`),
          remoteAs: Number(r.remoteAs ?? 65001),
          neighborAs: Number(r.neighborAs ?? r.remoteAs ?? 65001),
          ebgp: r.ebgp !== undefined ? !!r.ebgp : true,
          asPath: Array.isArray(r.asPath) ? r.asPath.map(Number) : String(r.asPath ?? '').split(/\s+/).filter(Boolean).map(Number),
          localPref: Number(r.localPref ?? 100),
          med: r.med !== undefined ? Number(r.med) : undefined,
          origin: parseOrigin(r.origin),
          nextHop: String(r.nextHop ?? '0.0.0.0'),
          igpCost: r.igpCost !== undefined ? Number(r.igpCost) : undefined,
          bgpId: r.bgpId,
          originatorId: r.originatorId,
          clusterList: Array.isArray(r.clusterList) ? r.clusterList.map(String) : undefined,
          communities: r.communities,
        });
      });
    });
  },
  'bgp.select'(sim: Sim, args: any) {
    const router = String(args.router ?? args.node);
    const prefixes: string[] = args.prefix ? [String(args.prefix)] : [...new Set(sim.table(router, 'bgp.adjRibIn').rows.map((r) => r.cells.prefix))];
    for (const p of prefixes) selectBestPath(sim, router, p, !!args.propagate);
  },
  'bgp.withdraw'(sim: Sim, args: any) {
    const from = String(args.from);
    const prefix = String(args.prefix);
    const targets: string[] = args.to ? [String(args.to)] : sim.table(from, 'bgp.peer').rows
      .filter((r) => r.cells.state === 'Established')
      .map((r) => sim.nodeByIp(r.cells.peer)?.id)
      .filter((x): x is string => !!x);
    for (const to of targets) {
      const dummy: BgpAttrs = {
        prefix, peer: '', peerIp: '', remoteAs: localAs(sim, from), neighborAs: 0, ebgp: true,
        asPath: [], localPref: 100, origin: 0, nextHop: '',
      };
      sendBgpUpdate(sim, from, to, dummy, true);
    }
  },
  'bgp.policy'(sim: Sim, args: any) {
    const router = String(args.router ?? args.node);
    const prefix = String(args.prefix);
    const table = sim.table(router, 'bgp.adjRibIn');
    const rows = table.rows.filter((r) => r.cells.prefix === prefix && (!args.peer || r.cells.peer === args.peer));
    for (const row of rows) {
      const attrs = { ...attrsFromRow(row) };
      if (args.localPref !== undefined) attrs.localPref = Number(args.localPref);
      if (args.med !== undefined) attrs.med = Number(args.med);
      if (args.prependAs !== undefined) attrs.asPath = [Number(args.prependAs), ...attrs.asPath];
      if (args.community !== undefined) attrs.communities = [...(attrs.communities ?? []), String(args.community)];
      sim.updateTableRow(router, 'bgp.adjRibIn', attrsToRow(router, 'adjRibIn', attrs), L(`策略修改：LOCAL_PREF/MED/AS_PATH 调整`, `Policy change: LOCAL_PREF/MED/AS_PATH modified`), 'RFC 4271 §5.1');
    }
    sim.emit('proto.decision', {
      node: router,
      data: {
        kind: 'bgp.policy',
        prefix,
        localPref: args.localPref,
        med: args.med,
        prependAs: args.prependAs,
        note: L(`应用策略：${prefix} 的 LOCAL_PREF=${args.localPref ?? '-'} MED=${args.med ?? '-'} AS_PATH prepend=${args.prependAs ?? '-'}，重新选路`, `Policy applied: ${prefix} LOCAL_PREF=${args.localPref ?? '-'} MED=${args.med ?? '-'} AS_PATH prepend=${args.prependAs ?? '-'}; rerun best-path`),
        rfc: 'RFC 4271 §9.1',
      },
    });
    selectBestPath(sim, router, prefix, true);
  },
  'bgp.reflect'(sim: Sim, args: any) {
    if (args.rr) sim.params['bgp.routeReflector'] = String(args.rr);
    if (args.clusterId) sim.params['bgp.clusterId'] = String(args.clusterId);
    (bgpActions['bgp.update'] as any)(sim, args);
  },
  'bgp.notification'(sim: Sim, args: any) {
    const from = String(args.from);
    const to = String(args.to);
    const peerRow = sim.table(from, 'bgp.peer').rows.find((r) => sim.nodeByIp(r.cells.peer)?.id === to);
    const peerIp = peerRow?.cells.peer ?? sim.iface(to)?.ip ?? '';
    const errorCode = Number(args.errorCode ?? 4);
    const errorSubcode = Number(args.errorSubcode ?? 0);
    const values = { ...bgpHeaderValues(3, 21), 'bgp.notif.errorCode': errorCode, 'bgp.notif.errorSubcode': errorSubcode, 'bgp.notif.data': String(args.data ?? '') };
    const dataBytes = Array.from(String(args.data ?? '')).map((ch) => ch.charCodeAt(0) & 0xff);
    sendBgpPacket(sim, from, to, 'bgp.notification', values, { kind: 'demo', fromNode: from }, dataBytes);
    const prevState = peerRow?.cells.state ?? 'Established';
    emitBgpState(sim, from, peerIp, prevState, 'Idle', `发送 NOTIFICATION（错误码 ${errorCode}/${errorSubcode}），关闭会话`, `Send NOTIFICATION (error ${errorCode}/${errorSubcode}); close session`);
    setPeerState(sim, from, peerIp, 'Idle');
    const toPeer = sim.table(to, 'bgp.peer').rows.find((r) => sim.nodeByIp(r.cells.peer)?.id === from);
    if (toPeer) {
      const toPeerIp = toPeer.cells.peer;
      emitBgpState(sim, to, toPeerIp, toPeer.cells.state, 'Idle', '收到 NOTIFICATION，关闭会话', 'NOTIFICATION received; close session');
      setPeerState(sim, to, toPeerIp, 'Idle');
    }
    sim.emit('explain.marker', {
      node: from,
      data: { text: L(`BGP NOTIFICATION：Error Code ${errorCode}，Error Subcode ${errorSubcode}，会话回到 Idle`, `BGP NOTIFICATION: Error Code ${errorCode}, Error Subcode ${errorSubcode}; session returns to Idle`) },
    });
  },
  'bgp.ibgp'(sim: Sim, args: any) {
    // convenience wrapper: run update from an eBGP peer into router, then show Non-RR split horizon and RR reflection
    const to = String(args.to);
    const prefix = String(args.prefix);
    if (args.update) {
      (bgpActions['bgp.update'] as any)(sim, args.update);
    }
    sim.at(60, () => selectBestPath(sim, to, prefix, true));
  },
};

export function getBgpPathAttributes() {
  return bgpPathAttributes;
}

export { bgpPathAttributes };


export function sendEvpnUpdatePacket(
  sim: Sim,
  fromNode: string,
  toNode: string,
  info: { routeType: number; routeLabel: string; vni: number; mac?: string; ip?: string; seq?: number; prefix?: string },
): void {
  const desc = `MP_REACH_NLRI(AFI=25 L2VPN, SAFI=70 EVPN) RouteType=${info.routeType}(${info.routeLabel}) RD=auto ESI=0 EthernetTag=${info.vni} MAC=${info.mac ?? '-'} IP=${info.ip ?? '-'} Label=${info.vni}${info.seq !== undefined ? ` Seq=${info.seq}` : ''}`;
  const nlriText = `${info.routeType} ${info.mac ?? info.prefix ?? ''} ${info.ip ?? ''}`.trim();
  const descBytes = Array.from(desc).map((ch) => ch.charCodeAt(0) & 0xff);
  const nlriBytes = Array.from(nlriText).map((ch) => ch.charCodeAt(0) & 0xff);
  const payloadBytes = [...descBytes, ...nlriBytes];
  const values = {
    ...bgpHeaderValues(2, 23 + payloadBytes.length),
    'bgp.update.withdrawnLen': 0,
    'bgp.update.withdrawn': '',
    'bgp.update.pathAttrLen': descBytes.length,
    'bgp.update.pathAttrs': desc,
    'bgp.update.nlri': nlriText,
  };
  sendBgpPacket(sim, fromNode, toNode, 'bgp.update', values, { kind: 'demo', fromNode }, payloadBytes);
}
