import { describe, expect, it } from 'bun:test';
import { loadScenario } from '../../src/content/catalog.ts';
import { setScenario, setTimeline, setTime, currentEventId, nextEvent, prevEvent } from '../../src/app/store.ts';
import { runScenario } from '../../src/engine/sim.ts';
import { adjacentEvent, applyEvent, emptyState, eventCountAt, eventsForStep, stateAt } from '../../src/engine/timeline.ts';
import type { TimelineWithInitial } from '../../src/engine/timeline.ts';
import { longestPrefixMatch, prefixContains, makeRow, createTable, upsertRow, removeRow, normalizePrefix } from '../../src/engine/tables.ts';

describe('timeline folding, snapshots and seek', () => {
  it('events are sorted and stateAt matches manual fold at arbitrary times', async () => {
    const s = (await loadScenario('l3.ipv4', 'ipv4.hop-by-hop'))!;
    const tl = runScenario(s) as TimelineWithInitial;
    expect(tl.duration).toBeGreaterThan(0);
    for (let i = 1; i < tl.events.length; i++) expect(tl.events[i].t).toBeGreaterThanOrEqual(tl.events[i - 1].t);
    for (const t of [0, 1, 17, 50, 100, 150, tl.duration]) {
      const st = stateAt(tl, t);
      const manual = structuredClone(tl.initialState ?? emptyState());
      const k = eventCountAt(tl, t);
      for (let i = 0; i < k; i++) applyEvent(manual, tl.events[i]);
      expect(st.nodes.R1?.tables.route?.rows.length).toBe(manual.nodes.R1?.tables.route?.rows.length);
      expect(Object.keys(st.packets).sort()).toEqual(Object.keys(manual.packets).sort());
      expect(st.t).toBe(t);
    }
  });

  it('snapshot cache handles long timelines and seek backwards/forwards identically', async () => {
    const s = (await loadScenario('rt.ospf', 'ospf.neighbor'))!;
    const tl = runScenario(s);
    expect(tl.events.length).toBeGreaterThan(50); // triggers snapshot interval 50
    const a = stateAt(tl, 35);
    const b = stateAt(tl, 5);
    const c = stateAt(tl, 35);
    expect(JSON.stringify(a)).toBe(JSON.stringify(c));
    expect(b.nodes.R1.tables['ospf.neighbor']!.rows[0].cells.state).not.toBe(a.nodes.R1.tables['ospf.neighbor']!.rows[0].cells.state);
  });

  it('keeps previously returned states immutable when seeking forward/backward', async () => {
    const s = (await loadScenario('l2.stp', 'stp.root-election'))!;
    const tl = runScenario(s);
    const a = stateAt(tl, tl.duration * 0.7);
    const snapshot = JSON.stringify(a);
    for (const t of [tl.duration, 0, tl.duration * 0.2, tl.duration * 0.7]) stateAt(tl, t);
    expect(JSON.stringify(a)).toBe(snapshot);
  });

  it('bounds retained packet history and keeps event packet references non-enumerable', async () => {
    const s = (await loadScenario('l2.stp', 'stp.root-election'))!;
    const tl = runScenario(s);
    const st = stateAt(tl, tl.duration);
    expect(Object.keys(st.packets).length).toBeLessThanOrEqual(32);
    const withPkt = tl.events.find((e) => e.data?.packet)!;
    expect(withPkt.data.packet.id).toBeTruthy();
    const serialized = JSON.stringify(tl.events);
    expect(serialized.includes('"fields"')).toBe(false);
    expect(serialized.includes('"layers"')).toBe(false);
    const field = withPkt.data.packet.layers[1].fields[0];
    expect(field.name.zh.length).toBeGreaterThan(0);
    expect(JSON.stringify(field)).not.toContain('"desc"');
  });

  it('stateAt interpolates in-flight packet progress', async () => {
    const s = (await loadScenario('l3.arp', 'arp.request-reply'))!;
    const tl = runScenario(s);
    const tx = tl.events.find((e) => e.kind === 'net.tx')!;
    const mid = stateAt(tl, tx.t + 25); // link delay 50ms
    const ps = Object.values(mid.packets).find((p) => p.id === tx.packet && p.status === 'in-flight');
    expect(ps).toBeTruthy();
    expect(ps!.progress).toBeGreaterThan(0);
    expect(ps!.progress).toBeLessThanOrEqual(0.6);
  });

  it('event stepping handles multiple events at the same timestamp in both directions', async () => {
    const s = (await loadScenario('l4.tcp', 'tcp.handshake-data'))!;
    const tl = runScenario(s);
    let start = -1;
    for (let i = 0; i < tl.events.length; i++) {
      let j = i;
      while (j + 1 < tl.events.length && tl.events[j + 1].t === tl.events[i].t) j++;
      if (j - i + 1 >= 3) { start = i; break; }
      i = j;
    }
    expect(start).toBeGreaterThanOrEqual(0);
    const e0 = tl.events[start], e1 = tl.events[start + 1], e2 = tl.events[start + 2];
    expect(e0.t).toBe(e1.t);
    expect(e1.t).toBe(e2.t);
    expect(adjacentEvent(tl, e0.id, e0.t, 1)?.id).toBe(e1.id);
    expect(adjacentEvent(tl, e2.id, e2.t, -1)?.id).toBe(e1.id);
    expect(adjacentEvent(tl, tl.events[0].id, tl.events[0].t, -1)).toBeUndefined();
    expect(adjacentEvent(tl, tl.events[tl.events.length - 1].id, tl.events[tl.events.length - 1].t, 1)).toBeUndefined();

    // Store navigation (used by ←/→ and timeline buttons) must move within a same-timestamp group and back.
    setScenario(s);
    setTimeline(tl);
    setTime(e1.t, e1.id);
    prevEvent();
    expect(currentEventId()).toBe(e0.id);
    nextEvent();
    expect(currentEventId()).toBe(e1.id);
    nextEvent();
    expect(currentEventId()).toBe(e2.id);
    prevEvent();
    expect(currentEventId()).toBe(e1.id);
  });

  it('eventsForStep resolves by eventKind/occurrence and eventId', async () => {
    const s = (await loadScenario('l3.arp', 'arp.request-reply'))!;
    const tl = runScenario(s);
    const ev = eventsForStep(tl, { eventKind: 'net.tx', occurrence: 1 });
    expect(ev).toBeTruthy();
    expect(ev!.kind).toBe('net.tx');
    expect(eventsForStep(tl, { eventId: ev!.id })).toBe(ev);
    expect(eventsForStep(tl, { eventKind: 'net.rx', occurrence: 99 })).toBeTruthy();
    expect(eventsForStep(tl, { eventKind: 'does.not.exist' })).toBeTruthy(); // runtime fallback anchors to the last event
    expect(eventsForStep(tl, { eventKind: 'does.not.exist' }, { strict: true })).toBeUndefined();
    expect(eventsForStep(tl, { eventId: 'missing' }, { strict: true })).toBeUndefined();
  });
});

describe('table operations', () => {
  it('longest prefix match picks most specific route', () => {
    const t = createTable('route');
    upsertRow(t, makeRow('r0', { prefix: '0.0.0.0/0', nextHop: 'a', iface: 'e0', metric: '10', source: 'static' }));
    upsertRow(t, makeRow('r8', { prefix: '10.0.0.0/8', nextHop: 'b', iface: 'e0', metric: '20', source: 'static' }));
    upsertRow(t, makeRow('r16', { prefix: '10.1.0.0/16', nextHop: 'c', iface: 'e0', metric: '30', source: 'static' }));
    upsertRow(t, makeRow('r24', { prefix: '10.1.2.0/24', nextHop: 'd', iface: 'e0', metric: '40', source: 'static' }));
    expect(longestPrefixMatch(t, '10.1.2.9')!.id).toBe('r24');
    expect(longestPrefixMatch(t, '10.1.5.9')!.id).toBe('r16');
    expect(longestPrefixMatch(t, '10.9.9.9')!.id).toBe('r8');
    expect(longestPrefixMatch(t, '8.8.8.8')!.id).toBe('r0');
    expect(prefixContains('10.1.0.0/16', '10.1.200.1')).toBe(true);
    expect(prefixContains('10.1.0.0/16', '10.2.0.1')).toBe(false);
    expect(normalizePrefix('10.1.2.99/24')).toBe('10.1.2.0/24');
    removeRow(t, 'r24');
    expect(longestPrefixMatch(t, '10.1.2.9')!.id).toBe('r16');
  });
});
