import type {
  Link, Node, Packet, Row, SimEvent, SimState, StateMachineInstance, TableKind, Timeline,
} from './types.ts';
import { createTable, removeRow, upsertRow } from './tables.ts';
import { stateMachines } from './defs.ts';

/** Optional initial state attached by the simulator; stateAt folds events on top of it. */
export interface TimelineWithInitial extends Timeline {
  initialState?: SimState;
  seed?: number;
}

const SNAPSHOT_INTERVAL = 50;

export function emptyState(): SimState {
  return { t: 0, nodes: {}, links: {}, packets: {} };
}

function cloneState(s: SimState): SimState {
  return structuredClone(s);
}

function ensureTable(node: Node, kind: TableKind) {
  if (!node.tables[kind]) node.tables[kind] = createTable(kind);
  return node.tables[kind]!;
}

function ensureMachine(node: Node, data: any, t: number, eventId: string): StateMachineInstance {
  const key = data.machine as string;
  if (!node.machines[key]) {
    const def = stateMachines[key];
    node.machines[key] = {
      proto: data.proto ?? def?.proto ?? 'ethernet',
      states: data.states ?? def?.states.map((x) => x.name) ?? [data.from, data.to],
      current: data.from,
      history: [],
    };
  }
  return node.machines[key];
}

/** Apply a single event to a (mutable) state. */
export function applyEvent(state: SimState, ev: SimEvent): void {
  const d = ev.data ?? {};
  switch (ev.kind) {
    case 'net.link': {
      if (d.linkId && state.links[d.linkId]) {
        state.links[d.linkId].up = d.up ?? state.links[d.linkId].up;
        if (typeof d.loss === 'number') state.links[d.linkId].loss = d.loss;
        if (typeof d.mtu === 'number') state.links[d.linkId].mtu = d.mtu;
        if (typeof d.cost === 'number') state.links[d.linkId].cost = d.cost;
      } else if (d.link) {
        state.links[d.link.id] = structuredClone(d.link);
      }
      break;
    }
    case 'net.tx': {
      const pkt: Packet | undefined = d.packet;
      const id: string | undefined = pkt?.id ?? d.packetId ?? ev.packet;
      if (!id) break;
      const layers = pkt ? structuredClone(pkt.layers) : (state.packets[id]?.layers ?? []);
      state.packets[id] = {
        id,
        status: 'in-flight',
        fromNode: d.fromNode,
        toNode: d.toNode,
        linkId: d.linkId ?? ev.link,
        txT: ev.t,
        arriveT: d.arriveT,
        progress: 0,
        layers,
        origin: d.origin,
        target: d.target,
      };
      break;
    }
    case 'net.rx': {
      const id: string | undefined = d.packetId ?? d.packet?.id ?? ev.packet;
      if (!id) break;
      const existing = state.packets[id];
      if (existing) {
        existing.status = 'arrived';
        existing.toNode = d.node ?? existing.toNode;
        if (d.arriveT !== undefined || existing.arriveT === undefined) existing.progress = 1;
        if (d.packet?.layers) existing.layers = structuredClone(d.packet.layers);
      } else if (d.packet) {
        state.packets[id] = {
          id, status: 'arrived', toNode: d.node, layers: structuredClone(d.packet.layers),
          txT: ev.t, arriveT: ev.t, progress: 1, fromNode: d.fromNode,
        };
      }
      break;
    }
    case 'net.drop': {
      const id: string | undefined = d.packetId ?? ev.packet;
      if (!id) break;
      const existing = state.packets[id];
      if (existing) {
        existing.status = 'dropped';
        existing.dropReason = d.reason;
        existing.toNode = d.node ?? existing.toNode;
      } else if (d.packet) {
        state.packets[id] = {
          id, status: 'dropped', dropReason: d.reason, toNode: d.node, layers: structuredClone(d.packet.layers),
          txT: ev.t, arriveT: ev.t, progress: 0.5,
        };
      }
      break;
    }
    case 'table.insert':
    case 'table.update': {
      const kind: TableKind | undefined = ev.table?.kind ?? d.tableKind;
      const nodeId = ev.node;
      if (!kind || !nodeId) break;
      const node = state.nodes[nodeId];
      if (!node) break;
      const table = ensureTable(node, kind);
      const row: Row | undefined = d.row;
      if (row) {
        const copy = structuredClone(row);
        copy.meta = { ...(copy.meta ?? {}), updatedAt: ev.t };
        upsertRow(table, copy);
      } else if (d.rowId && d.patch) {
        const existing = table.rows.find((r) => r.id === d.rowId);
        if (existing) {
          Object.assign(existing.cells, d.patch.cells ?? {});
          existing.meta = { ...(existing.meta ?? {}), ...(d.patch.meta ?? {}), updatedAt: ev.t };
        }
      }
      break;
    }
    case 'table.remove':
    case 'table.age': {
      const kind: TableKind | undefined = ev.table?.kind ?? d.tableKind;
      const nodeId = ev.node;
      if (!kind || !nodeId) break;
      const node = state.nodes[nodeId];
      if (!node) break;
      const table = node.tables[kind];
      if (!table) break;
      if (d.remove) {
        for (const rid of d.remove as string[]) removeRow(table, rid);
      }
      if (d.patch && ev.table?.rowId) {
        const existing = table.rows.find((r) => r.id === ev.table?.rowId);
        if (existing) Object.assign(existing.cells, d.patch.cells ?? {});
      }
      if (d.age !== undefined && ev.table?.rowId) {
        const existing = table.rows.find((r) => r.id === ev.table?.rowId);
        if (existing) existing.cells.age = String(d.age);
      }
      break;
    }
    case 'proto.state': {
      const nodeId = ev.node;
      if (!nodeId) break;
      const node = state.nodes[nodeId];
      if (!node) break;
      const inst = ensureMachine(node, d, ev.t, ev.id);
      inst.current = d.to;
      inst.history.push({
        t: ev.t, from: d.from, to: d.to, reason: d.reason ?? { zh: '', en: '' }, eventId: ev.id,
      });
      break;
    }
    case 'explain.marker': {
      if (d.updateNode && d.nodeId) {
        const n = state.nodes[d.nodeId];
        if (n && d.patch) Object.assign(n, d.patch);
      }
      if (d.ifaceUpdate && d.nodeId) {
        const n = state.nodes[d.nodeId];
        const i = n?.ifaces.find((x) => x.id === d.ifaceUpdate.ifaceId);
        if (i && d.ifaceUpdate.patch) Object.assign(i, d.ifaceUpdate.patch);
      }
      break;
    }
    default:
      break;
  }
  state.t = ev.t;
}

interface CacheEntry { eventCount: number; state: SimState }

const cacheMap = new WeakMap<Timeline, CacheEntry[]>();

function getCache(tl: Timeline): CacheEntry[] {
  let cache = cacheMap.get(tl);
  if (cache) return cache;
  const init = (tl as TimelineWithInitial).initialState ?? emptyState();
  const state = cloneState(init);
  cache = [{ eventCount: 0, state: cloneState(state) }];
  for (let i = 0; i < tl.events.length; i++) {
    applyEvent(state, tl.events[i]);
    if ((i + 1) % SNAPSHOT_INTERVAL === 0) {
      cache.push({ eventCount: i + 1, state: cloneState(state) });
    }
  }
  cache.push({ eventCount: tl.events.length, state: cloneState(state) });
  cacheMap.set(tl, cache);
  return cache;
}

export function eventCountAt(tl: Timeline, t: number): number {
  // events are sorted ascending by t; return count of events with ev.t <= t
  let lo = 0, hi = tl.events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tl.events[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function stateAt(tl: Timeline, t: number): SimState {
  const cache = getCache(tl);
  const k = eventCountAt(tl, t);
  let snap = cache[0];
  for (const entry of cache) {
    if (entry.eventCount <= k) snap = entry;
    else break;
  }
  const state = cloneState(snap.state);
  for (let i = snap.eventCount; i < k; i++) applyEvent(state, tl.events[i]);
  state.t = t;
  // interpolate in-flight packet progress
  for (const p of Object.values(state.packets)) {
    if (p.status === 'in-flight' && p.arriveT !== undefined && p.txT <= t) {
      const span = p.arriveT - p.txT;
      p.progress = span <= 0 ? 1 : Math.max(0, Math.min(1, (t - p.txT) / span));
    }
  }
  return state;
}

/** Return the latest packet snapshot by id across the timeline up to t. */
export function packetAt(tl: Timeline, t: number, id: string) {
  const st = stateAt(tl, t);
  return st.packets[id];
}

export function eventsForStep(tl: Timeline, bind: { eventId?: string; eventKind?: string; at?: number; occurrence?: number }): SimEvent | undefined {
  if (bind.eventId) return tl.events.find((e) => e.id === bind.eventId);
  let matches = tl.events;
  if (bind.eventKind) matches = matches.filter((e) => e.kind === bind.eventKind);
  if (bind.at !== undefined) matches = matches.filter((e) => e.t === bind.at);
  if (matches.length === 0) return undefined;
  const idx = (bind.occurrence ?? 1) - 1;
  return matches[Math.min(Math.max(idx, 0), matches.length - 1)];
}

export { SNAPSHOT_INTERVAL };
