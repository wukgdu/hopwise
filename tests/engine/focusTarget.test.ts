import { describe, expect, it } from 'bun:test';
import { loadScenario } from '../../src/content/catalog.ts';
import { runScenario } from '../../src/engine/sim.ts';
import { stateAt } from '../../src/engine/timeline.ts';
import { findPacketTimeTarget, findRowTimeTarget, findStateTimeTarget } from '../../src/app/focusTarget.ts';

describe('focus target fallback lookup', () => {
  it('finds an event packet containing a field that does not exist in the current state window', async () => {
    const sc = (await loadScenario('l4.udp', 'udp.ports-checksum'))!;
    const tl = runScenario(sc);
    const hit = findPacketTimeTarget(tl, 0, (p) => p.layers.some((l) => l.fields.some((f) => f.id === 'udp.srcPort')));
    expect(hit).toBeTruthy();
    expect(hit!.t).toBeGreaterThan(0);
    expect(findPacketTimeTarget(tl, 0, (p) => p.layers.some((l) => l.fields.some((f) => f.id === 'no.such.field')))).toBeUndefined();
  });

  it('finds an earlier event where a route row exists after it has been withdrawn', async () => {
    const sc = (await loadScenario('rt.ospf', 'ospf.converge'))!;
    const tl = runScenario(sc);
    const row = 'route:R1:10.0.3.0/24';
    const end = stateAt(tl, tl.duration);
    expect(end.nodes.R1.tables.route?.rows.some((r) => r.id === row)).toBe(false);
    const hit = findRowTimeTarget(tl, tl.duration, 'route', row);
    expect(hit).toBeTruthy();
    const at = stateAt(tl, hit!.t);
    expect(at.nodes[hit!.nodeId ?? 'R1'].tables.route?.rows.some((r) => r.id === row)).toBe(true);
  });

  it('finds a protocol state transition for a state not current now', async () => {
    const sc = (await loadScenario('rt.ospf', 'ospf.neighbor'))!;
    const tl = runScenario(sc);
    const hit = findStateTimeTarget(tl, 0, 'ospf.neighbor:R1:2.2.2.2', 'Full');
    expect(hit).toBeTruthy();
    expect(hit!.t).toBe(50);
    expect(hit!.nodeId).toBe('R1');
  });
});
