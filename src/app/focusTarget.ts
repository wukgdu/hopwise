import type { Packet, TableKind, Timeline } from '../engine/types.ts';

export interface FocusTimeTarget {
  t: number;
  eventId: string;
  nodeId?: string;
  packetId?: string;
}

function nearer(best: FocusTimeTarget | undefined, bestDist: number, cand: FocusTimeTarget, dist: number): boolean {
  if (!best) return true;
  if (dist < bestDist - 1e-6) return true;
  return Math.abs(dist - bestDist) <= 1e-6 && cand.t > best.t;
}

/** Find the event nearest `now` whose packet satisfies `predicate` (used when a focus chip points to a packet/field not present in the current 32-packet state window). */
export function findPacketTimeTarget(tl: Timeline | undefined, now: number, predicate: (packet: Packet, eventData: any) => boolean): FocusTimeTarget | undefined {
  if (!tl) return undefined;
  let best: FocusTimeTarget | undefined;
  let bestDist = Infinity;
  for (const ev of tl.events) {
    const data: any = ev.data ?? {};
    const packet = data.packet as Packet | undefined;
    if (!packet || !Array.isArray(packet.layers)) continue;
    if (!predicate(packet, data)) continue;
    const dist = Math.abs(ev.t - now);
    if (nearer(best, bestDist, { t: ev.t, eventId: ev.id, nodeId: ev.node, packetId: packet.id }, dist)) {
      best = { t: ev.t, eventId: ev.id, nodeId: ev.node, packetId: packet.id };
      bestDist = dist;
    }
  }
  return best;
}

/** Find the nearest event where a table row is inserted/updated so clicking a reference to a previously removed row can jump to when it existed. */
export function findRowTimeTarget(tl: Timeline | undefined, now: number, table: TableKind, rowId: string): FocusTimeTarget | undefined {
  if (!tl) return undefined;
  let best: FocusTimeTarget | undefined;
  let bestDist = Infinity;
  for (const ev of tl.events) {
    if (ev.kind !== 'table.insert' && ev.kind !== 'table.update') continue;
    const data: any = ev.data ?? {};
    const row = data.row;
    const kind = ev.table?.kind ?? data.tableKind ?? row?.tableKind;
    if (kind && kind !== table) continue;
    const rid = ev.table?.rowId ?? data.rowId ?? row?.id;
    if (rid !== rowId) continue;
    const dist = Math.abs(ev.t - now);
    const cand = { t: ev.t, eventId: ev.id, nodeId: ev.node };
    if (nearer(best, bestDist, cand, dist)) {
      best = cand;
      bestDist = dist;
    }
  }
  return best;
}

/** Find the nearest protocol state transition event for a machine/state pair. */
export function findStateTimeTarget(tl: Timeline | undefined, now: number, machine: string, state: string): FocusTimeTarget | undefined {
  if (!tl) return undefined;
  let best: FocusTimeTarget | undefined;
  let bestDist = Infinity;
  let bestRank = 99;
  for (const ev of tl.events) {
    if (ev.kind !== 'proto.state') continue;
    const data: any = ev.data ?? {};
    if (data.machine !== machine) continue;
    const rank = data.to === state ? 0 : data.from === state ? 1 : Array.isArray(data.states) && data.states.includes(state) ? 2 : -1;
    if (rank < 0) continue;
    const dist = Math.abs(ev.t - now);
    if (
      !best
      || rank < bestRank
      || (rank === bestRank && (dist < bestDist - 1e-6 || (Math.abs(dist - bestDist) <= 1e-6 && ev.t > best.t)))
    ) {
      best = { t: ev.t, eventId: ev.id, nodeId: ev.node };
      bestDist = dist;
      bestRank = rank;
    }
  }
  return best;
}
