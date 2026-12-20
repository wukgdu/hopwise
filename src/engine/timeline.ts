import type {
  Link, Node, Packet, Row, SimEvent, SimState, StateMachineInstance, TableKind, Timeline,
} from './types.ts';
import { createTable, removeRow, upsertRow } from './tables.ts';
import { stateMachines } from './defs.ts';
import { compareAscii } from './packet.ts';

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


const PACKET_HISTORY_LIMIT = 32;

function prunePackets(packets: Record<string, import('./types.ts').PacketState>, _now: number): Record<string, import('./types.ts').PacketState> {
  const entries = Object.entries(packets);
  if (entries.length <= PACKET_HISTORY_LIMIT) return packets;
  const keep = new Set<string>();
  for (const [id, p] of entries) if (p.status === 'in-flight') keep.add(id);
  const others = entries
    .filter(([, p]) => p.status !== 'in-flight')
    .sort((a, b) => (b[1].txT - a[1].txT) || compareAscii(a[0], b[0]));
  for (const [id] of others) {
    if (keep.size >= PACKET_HISTORY_LIMIT) break;
    keep.add(id);
  }
  if (keep.size === entries.length) return packets;
  const next: Record<string, import('./types.ts').PacketState> = {};
  for (const [id, p] of entries) if (keep.has(id)) next[id] = p;
  return next;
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

/** Persistent (copy-on-write) event application: shares untouched nodes/packets/rows. */
function applyEventPersistent(prev: SimState, ev: SimEvent): SimState {
  const d = ev.data ?? {};
  let state: SimState = { ...prev, t: ev.t };
  switch (ev.kind) {
    case 'net.link': {
      if (d.linkId && prev.links[d.linkId]) {
        const old = prev.links[d.linkId];
        const next: Link = { ...old };
        if (d.up !== undefined) next.up = d.up;
        if (typeof d.loss === 'number') next.loss = d.loss;
        if (typeof d.mtu === 'number') next.mtu = d.mtu;
        if (typeof d.cost === 'number') next.cost = d.cost;
        state = { ...state, links: { ...prev.links, [d.linkId]: next } };
      } else if (d.link) {
        state = { ...state, links: { ...prev.links, [d.link.id]: structuredClone(d.link) } };
      }
      break;
    }
    case 'net.tx': {
      const pkt: Packet | undefined = d.packet;
      const id: string | undefined = pkt?.id ?? d.packetId ?? ev.packet;
      if (!id) break;
      const layers = pkt ? pkt.layers : (prev.packets[id]?.layers ?? []);
      state = {
        ...state,
        packets: {
          ...prev.packets,
          [id]: {
            id, status: 'in-flight', fromNode: d.fromNode, toNode: d.toNode,
            linkId: d.linkId ?? ev.link, txT: ev.t, arriveT: d.arriveT, progress: 0,
            layers, origin: d.origin, target: d.target,
          },
        },
      };
      break;
    }
    case 'net.rx': {
      const id: string | undefined = d.packetId ?? d.packet?.id ?? ev.packet;
      if (!id) break;
      const existing = prev.packets[id];
      if (existing) {
        const next = { ...existing, status: 'arrived' as const, toNode: d.node ?? existing.toNode };
        if (d.arriveT !== undefined || existing.arriveT === undefined) next.progress = 1;
        if (d.packet?.layers) next.layers = d.packet.layers;
        state = { ...state, packets: { ...prev.packets, [id]: next } };
      } else if (d.packet) {
        state = {
          ...state,
          packets: {
            ...prev.packets,
            [id]: {
              id, status: 'arrived', toNode: d.node, layers: d.packet.layers,
              txT: ev.t, arriveT: ev.t, progress: 1, fromNode: d.fromNode,
            },
          },
        };
      }
      break;
    }
    case 'net.drop': {
      const id: string | undefined = d.packetId ?? ev.packet;
      if (!id) break;
      const existing = prev.packets[id];
      if (existing) {
        state = {
          ...state,
          packets: {
            ...prev.packets,
            [id]: { ...existing, status: 'dropped', dropReason: d.reason, toNode: d.node ?? existing.toNode },
          },
        };
      } else if (d.packet) {
        state = {
          ...state,
          packets: {
            ...prev.packets,
            [id]: {
              id, status: 'dropped', dropReason: d.reason, toNode: d.node, layers: d.packet.layers,
              txT: ev.t, arriveT: ev.t, progress: 0.5,
            },
          },
        };
      }
      break;
    }
    case 'table.insert':
    case 'table.update': {
      const kind: TableKind | undefined = ev.table?.kind ?? d.tableKind;
      const nodeId = ev.node;
      if (!kind || !nodeId) break;
      const prevNode = prev.nodes[nodeId];
      if (!prevNode) break;
      const oldTable = prevNode.tables[kind] ?? createTable(kind);
      const rows = [...oldTable.rows];
      const row: Row | undefined = d.row;
      if (row) {
        const copy: Row = { ...row, cells: { ...row.cells }, meta: { ...(row.meta ?? {}), updatedAt: ev.t } };
        const idx = rows.findIndex((r) => r.id === copy.id);
        if (idx >= 0) rows[idx] = copy;
        else rows.push(copy);
      } else if (d.rowId && d.patch) {
        const idx = rows.findIndex((r) => r.id === d.rowId);
        if (idx >= 0) {
          const existing = rows[idx];
          rows[idx] = {
            ...existing,
            cells: { ...existing.cells, ...(d.patch.cells ?? {}) },
            meta: { ...(existing.meta ?? {}), ...(d.patch.meta ?? {}), updatedAt: ev.t },
          };
        }
      }
      const newTable = { ...oldTable, rows };
      const newNode: Node = { ...prevNode, tables: { ...prevNode.tables, [kind]: newTable } };
      state = { ...state, nodes: { ...prev.nodes, [nodeId]: newNode } };
      break;
    }
    case 'table.remove':
    case 'table.age': {
      const kind: TableKind | undefined = ev.table?.kind ?? d.tableKind;
      const nodeId = ev.node;
      if (!kind || !nodeId) break;
      const prevNode = prev.nodes[nodeId];
      const oldTable = prevNode?.tables[kind];
      if (!prevNode || !oldTable) break;
      let rows = [...oldTable.rows];
      if (d.remove) {
        const removeIds = new Set(d.remove as string[]);
        rows = rows.filter((r) => !removeIds.has(r.id));
      }
      if (d.patch && ev.table?.rowId) {
        const idx = rows.findIndex((r) => r.id === ev.table?.rowId);
        if (idx >= 0) {
          const existing = rows[idx];
          rows[idx] = {
            ...existing,
            cells: { ...existing.cells, ...(d.patch.cells ?? {}) },
            meta: { ...(existing.meta ?? {}), ...(d.patch.meta ?? {}) },
          };
        }
      }
      if (d.age !== undefined && ev.table?.rowId) {
        const idx = rows.findIndex((r) => r.id === ev.table?.rowId);
        if (idx >= 0) {
          const existing = rows[idx];
          rows[idx] = { ...existing, cells: { ...existing.cells, age: String(d.age) } };
        }
      }
      const newTable = { ...oldTable, rows };
      const newNode: Node = { ...prevNode, tables: { ...prevNode.tables, [kind]: newTable } };
      state = { ...state, nodes: { ...prev.nodes, [nodeId]: newNode } };
      break;
    }
    case 'proto.state': {
      const nodeId = ev.node;
      if (!nodeId) break;
      const prevNode = prev.nodes[nodeId];
      if (!prevNode) break;
      const key = d.machine as string;
      const old = prevNode.machines[key];
      const def = stateMachines[key];
      const nextInst: StateMachineInstance = old
        ? {
            ...old,
            current: d.to,
            history: [...old.history, { t: ev.t, from: d.from, to: d.to, reason: d.reason ?? { zh: '', en: '' }, eventId: ev.id }],
          }
        : {
            proto: d.proto ?? def?.proto ?? 'ethernet',
            states: d.states ?? def?.states.map((x) => x.name) ?? [d.from, d.to],
            current: d.to,
            history: [{ t: ev.t, from: d.from, to: d.to, reason: d.reason ?? { zh: '', en: '' }, eventId: ev.id }],
          };
      if (!old) nextInst.current = d.from;
      if (!old) {
        // fresh instance starts at `from`, then records the transition
        nextInst.current = d.to;
      }
      const newNode: Node = { ...prevNode, machines: { ...prevNode.machines, [key]: nextInst } };
      state = { ...state, nodes: { ...prev.nodes, [nodeId]: newNode } };
      break;
    }
    case 'explain.marker': {
      if (d.updateNode && d.nodeId) {
        const n = prev.nodes[d.nodeId];
        if (n && d.patch) {
          state = { ...state, nodes: { ...prev.nodes, [d.nodeId]: { ...n, ...d.patch } } };
        }
      }
      if (d.ifaceUpdate && d.nodeId) {
        const n = (state.nodes[d.nodeId] ?? prev.nodes[d.nodeId]);
        if (n) {
          let changed = false;
          const ifaces = n.ifaces.map((i) => {
            if (i.id !== d.ifaceUpdate.ifaceId) return i;
            changed = true;
            return { ...i, ...(d.ifaceUpdate.patch ?? {}) };
          });
          if (changed) {
            state = { ...state, nodes: { ...state.nodes, [d.nodeId]: { ...n, ifaces } } };
          }
        }
      }
      break;
    }
    default:
      break;
  }
  const pruned = prunePackets(state.packets, ev.t);
  if (pruned !== state.packets) state = { ...state, packets: pruned };
  return state;
}

interface TimelineCache {
  checkpoints: Map<number, SimState>;
  lastK: number;
  lastBase: SimState;
}

const cacheMap = new WeakMap<Timeline, TimelineCache>();

function getTimelineCache(tl: Timeline): TimelineCache {
  let cache = cacheMap.get(tl);
  if (!cache) {
    const initial = (tl as TimelineWithInitial).initialState ?? emptyState();
    cache = { checkpoints: new Map([[0, initial]]), lastK: 0, lastBase: initial };
    cacheMap.set(tl, cache);
  }
  return cache;
}

function baseStateAt(tl: Timeline, k: number): SimState {
  const cache = getTimelineCache(tl);
  if (cache.lastK === k) return cache.lastBase;
  if (cache.lastK < k) {
    let state = cache.lastBase;
    for (let i = cache.lastK; i < k; i++) {
      state = applyEventPersistent(state, tl.events[i]);
      if ((i + 1) % SNAPSHOT_INTERVAL === 0) cache.checkpoints.set(i + 1, state);
    }
    cache.lastK = k;
    cache.lastBase = state;
    return state;
  }
  // Backward seek: start from nearest checkpoint <= k and fold forward.
  let cp = Math.floor(k / SNAPSHOT_INTERVAL) * SNAPSHOT_INTERVAL;
  while (cp > 0 && !cache.checkpoints.has(cp)) cp -= SNAPSHOT_INTERVAL;
  let state = cache.checkpoints.get(cp);
  if (!state) {
    state = (tl as TimelineWithInitial).initialState ?? emptyState();
    cp = 0;
    cache.checkpoints.set(0, state);
  }
  for (let i = cp; i < k; i++) {
    state = applyEventPersistent(state, tl.events[i]);
    if ((i + 1) % SNAPSHOT_INTERVAL === 0) cache.checkpoints.set(i + 1, state);
  }
  cache.lastK = k;
  cache.lastBase = state;
  return state;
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
  const k = eventCountAt(tl, t);
  const base = baseStateAt(tl, k);
  // Interpolate in-flight packet progress in a shallow view; table/node data is shared and immutable.
  let changedPackets: Record<string, import('./types.ts').PacketState> | undefined;
  for (const [id, p] of Object.entries(base.packets)) {
    if (p.status === 'in-flight' && p.arriveT !== undefined && p.txT <= t) {
      const span = p.arriveT - p.txT;
      const progress = span <= 0 ? 1 : Math.max(0, Math.min(1, (t - p.txT) / span));
      if (progress !== p.progress) {
        if (!changedPackets) changedPackets = {};
        changedPackets[id] = { ...p, progress };
      }
    }
  }
  return {
    ...base,
    t,
    packets: changedPackets ? { ...base.packets, ...changedPackets } : base.packets,
  };
}

/** Return the latest packet snapshot by id across the timeline up to t. */
export function packetAt(tl: Timeline, t: number, id: string) {
  const st = stateAt(tl, t);
  return st.packets[id];
}

/** Resolve the previous/next event relative to the currently selected event, including events sharing a timestamp. */
export function adjacentEvent(tl: Timeline, currentId: string | undefined, t: number, dir: -1 | 1): SimEvent | undefined {
  let idx = -1;
  if (currentId) {
    const i = tl.events.findIndex((e) => e.id === currentId);
    if (i >= 0 && tl.events[i].t <= t + 1e-6) idx = i;
  }
  if (idx < 0) {
    const k = eventCountAt(tl, t);
    if (k > 0) idx = k - 1;
  }
  const nextIdx = idx + dir;
  if (nextIdx < 0 || nextIdx >= tl.events.length) return undefined;
  return tl.events[nextIdx];
}

export function eventsForStep(
  tl: Timeline,
  bind: { eventId?: string; eventKind?: string; at?: number; occurrence?: number },
  opts: { strict?: boolean } = {},
): SimEvent | undefined {
  if (bind.eventId) return tl.events.find((e) => e.id === bind.eventId);
  let matches = tl.events;
  if (bind.eventKind) matches = matches.filter((e) => e.kind === bind.eventKind);
  if (bind.at !== undefined) matches = matches.filter((e) => e.t === bind.at);
  if (matches.length === 0) {
    if (opts.strict) return undefined;
    // A destructive parameter/fault may prevent the expected event from ever happening.
    // Anchor the explanation step to the last available event instead of dropping to t=0.
    return tl.events.length > 0 ? tl.events[tl.events.length - 1] : undefined;
  }
  const idx = (bind.occurrence ?? 1) - 1;
  return matches[Math.min(Math.max(idx, 0), matches.length - 1)];
}

export { SNAPSHOT_INTERVAL };
