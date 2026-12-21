import { describe, expect, it } from 'bun:test';
import { loadScenario } from '../../src/content/catalog.ts';
import { Sim, runScenario } from '../../src/engine/sim.ts';

describe('deterministic link loss modes', () => {
  it('defaults to dropping the first packet only, independent of the simulator seed', async () => {
    const sc: any = structuredClone(await loadScenario('l3.arp', 'arp.request-reply'));
    const opts = { faultOverrides: { 'fault.link.loss': true } };
    const a = runScenario(sc, { ...opts, seed: 1 });
    const b = runScenario(sc, { ...opts, seed: 99991 });
    expect(JSON.stringify(a.events)).toBe(JSON.stringify(b.events));
    const firstTx = a.events.find((e: any) => e.kind === 'net.tx' && e.link === 'L-AB')!;
    const drops = a.events.filter((e: any) => e.kind === 'net.drop' && e.data.reason === 'loss');
    expect(drops.map((e: any) => e.packet)).toEqual([firstTx.packet]);
    const sim = new Sim(sc, opts);
    sim.run();
    expect(sim.rng.draws).toBe(0);
  });

  it('every-n drops exactly every Nth transmission on the lossy link', async () => {
    const sc: any = structuredClone(await loadScenario('l4.udp', 'udp.ports-checksum'));
    sc.faults[0].lossMode = 'every-n';
    sc.faults[0].lossEvery = 2;
    const tl = runScenario(sc, { faultOverrides: { 'fault.link.loss': true } });
    const txPackets = tl.events.filter((e: any) => e.kind === 'net.tx' && e.link === 'L-AB').map((e: any) => e.packet);
    const dropped = new Set(tl.events.filter((e: any) => e.kind === 'net.drop' && e.data.reason === 'loss').map((e: any) => e.packet));
    expect(txPackets.length).toBeGreaterThan(2);
    expect(txPackets.every((p: string, i: number) => dropped.has(p) === ((i + 1) % 2 === 0))).toBe(true);
  });

  it('random loss uses the seeded PRNG only when explicitly requested', async () => {
    const sc: any = structuredClone(await loadScenario('l4.udp', 'udp.ports-checksum'));
    sc.faults[0].lossMode = 'random';
    sc.faults[0].value = 0.5;
    const opts = { faultOverrides: { 'fault.link.loss': true } };
    const simA = new Sim(sc, { ...opts, seed: 1 });
    simA.run();
    const simB = new Sim(sc, { ...opts, seed: 1 });
    simB.run();
    expect(simA.rng.draws).toBeGreaterThan(0);
    expect(JSON.stringify(simA.events)).toBe(JSON.stringify(simB.events));
  });
});
