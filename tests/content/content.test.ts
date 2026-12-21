import { describe, expect, it } from 'bun:test';
import { loadAllChapters, loadScenario } from '../../src/content/catalog.ts';
import { runScenario } from '../../src/engine/sim.ts';
import { eventsForStep, stateAt } from '../../src/engine/timeline.ts';
import { validateAll } from '../../scripts/validate-content.ts';
import { LOSS_SEED_SET, validateGlossary, validateProtocolDefinitions, validateScenario } from '../../src/engine/validate.ts';
import { glossary } from '../../src/i18n/glossary.ts';
import type { ChapterId, Scenario } from '../../src/engine/types.ts';

const EXPECTED_CHAPTERS: ChapterId[] = [
  'l2.ethernet', 'l2.vlan', 'l2.stp', 'l2.lacp',
  'l3.arp', 'l3.ipv4', 'l3.icmp', 'l3.ipv6', 'l3.dhcp',
  'l4.udp', 'l4.tcp', 'rt.ospf', 'rt.ospfv3', 'rt.bgp', 'rt.rip', 'rt.isis', 'dc.vxlan', 'dc.evpn',
];

describe('content validation', () => {
  it('all chapters exist and each has scenarios', async () => {
    const chapters = await loadAllChapters();
    expect(chapters.map((c) => c.id).sort()).toEqual([...EXPECTED_CHAPTERS].sort());
    for (const { chapter } of chapters) {
      expect(chapter.scenarios.length).toBeGreaterThan(0);
    }
  });

  it('protocol definitions and glossary pass validation', () => {
    expect(validateProtocolDefinitions().filter((i) => i.level === 'error')).toEqual([]);
    expect(validateGlossary(glossary).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('all content passes full validation including param/fault re-simulation', async () => {
    const issues = await validateAll({ runFaults: true });
    const errors = issues.filter((i) => i.level === 'error');
    if (errors.length) console.error(errors.slice(0, 20));
    expect(errors).toEqual([]);
  }, 60000);

  it('every scenario timeline is deterministic across two runs', async () => {
    const chapters = await loadAllChapters();
    for (const { chapter } of chapters) {
      for (const sc of chapter.scenarios) {
        const a = runScenario(sc);
        const b = runScenario(sc);
        expect(JSON.stringify(a), sc.id).toBe(JSON.stringify(b));
      }
    }
  }, 30000);

  it('validateScenario rejects explanation steps that go backwards in the timeline', async () => {
    const base = structuredClone((await loadScenario('l3.ipv4', 'ipv4.hop-by-hop'))!);
    base.id = 'backwards-step-order-test';
    base.steps = [base.steps[1], base.steps[0], ...base.steps.slice(2)];
    const issues = validateScenario(base);
    expect(issues.some((i) => i.level === 'error' && i.message.includes('does not advance'))).toBe(true);
  });

  it('strict variant validation catches active-only steps missing under passive LACP without when conditions', async () => {
    const sc = structuredClone((await loadScenario('l2.lacp', 'lacp.negotiate'))!);
    sc.id = 'lacp-strict-variant-test';
    for (const step of sc.steps) if (step.id === 'lacp.pdu' || step.id === 'lacp.attached') delete step.when;
    const issues = validateScenario(sc, { runFaults: true });
    expect(issues.some((i) => i.level === 'error' && i.where.includes('lacp.mode=passive') && i.message.includes('bind does not resolve'))).toBe(true);
  });

  it('variant validation rejects steps that do not advance monotonically in a parameter variant', async () => {
    const sc = structuredClone((await loadScenario('l3.ipv4', 'ipv4.hop-by-hop'))!);
    sc.id = 'variant-order-test';
    for (const step of sc.steps) {
      if (step.id === 'ipv4.first-hop' || step.id === 'ipv4.second-hop') delete step.when;
    }
    const issues = validateScenario(sc, { runFaults: true });
    expect(issues.some((i) => i.level === 'error' && i.where.includes('ipv4.ttl=min') && i.message.includes('does not advance'))).toBe(true);
  });

  it('variant validation rejects a variant with zero visible explanation steps', async () => {
    const sc = structuredClone((await loadScenario('l4.tcp', 'tcp.retransmit'))!);
    sc.id = 'variant-empty-steps-test';
    sc.steps = sc.steps.filter((step) => step.id !== 'rto.link-down');
    const issues = validateScenario(sc, { runFaults: true });
    expect(issues.some((i) => i.level === 'error' && i.where.includes('fault.fault.link.down') && i.message.includes('No visible explanation steps'))).toBe(true);
  });

  it('combination validation catches a parameter extreme paired with all faults', async () => {
    const sc = structuredClone((await loadScenario('l3.ipv4', 'ipv4.lpm'))!);
    sc.id = 'combo-variant-order-test';
    const ttlExpired = sc.steps.find((step) => step.id === 'lpm.ttl-expired')!;
    delete ttlExpired.when!.fault;
    delete ttlExpired.when!.active;
    const issues = validateScenario(sc, { runFaults: true });
    expect(issues.some((i) => i.level === 'error' && i.where.includes('combo.param.ipv4.ttl=min+allFaults') && i.message.includes('bind does not resolve'))).toBe(true);
  });

  it('fixed seed set for explicit random-loss validation is bounded and unique', () => {
    expect(LOSS_SEED_SET.length).toBeGreaterThanOrEqual(8);
    expect(LOSS_SEED_SET.length).toBeLessThanOrEqual(16);
    expect(new Set(LOSS_SEED_SET).size).toBe(LOSS_SEED_SET.length);
    expect(LOSS_SEED_SET).toContain(0x5eed);
  });

  it('explicit random-loss variants are validated across the fixed seed set', async () => {
    const sc = structuredClone((await loadScenario('l4.tcp', 'tcp.handshake-data'))!);
    sc.id = 'random-loss-seed-test';
    sc.faults[0].lossMode = 'random';
    sc.faults[0].value = 0.2;
    const issues = validateScenario(sc, { runFaults: true });
    expect(issues.some((i) => i.level === 'error' && i.where.includes('@seed=2') && i.message.includes('bind does not resolve'))).toBe(true);
  });

  it('loss faults are deterministic across simulator seeds', async () => {
    const chapters = await loadAllChapters();
    for (const { chapter } of chapters) {
      for (const sc of chapter.scenarios) {
        if (!sc.faults.some((f) => f.kind === 'loss')) continue;
        const allFaults = Object.fromEntries(sc.faults.map((f) => [f.id, true]));
        const variants = [
          ...sc.faults.filter((f) => f.kind === 'loss').map((f) => ({ faultOverrides: { [f.id]: true } })),
          { faultOverrides: allFaults },
        ];
        for (const variant of variants) {
          const reference = JSON.stringify(runScenario(sc, variant).events);
          for (const seed of LOSS_SEED_SET) {
            expect(JSON.stringify(runScenario(sc, { ...variant, seed }).events), `${sc.id} seed=${seed}`).toBe(reference);
          }
        }
      }
    }
  });

  it('active loss faults require a visible fault-specific explanation step', async () => {
    const sc = structuredClone((await loadScenario('l4.udp', 'udp.ports-checksum'))!);
    sc.id = 'loss-coverage-test';
    sc.steps = sc.steps.filter((step) => step.id !== 'udp.loss');
    let issues = validateScenario(sc, { runFaults: true });
    expect(issues.some((i) => i.level === 'error' && i.where.includes('fault.fault.link.loss') && i.message.includes('Active loss fault has no visible explanation step'))).toBe(true);

    const hidden = structuredClone((await loadScenario('l4.udp', 'udp.ports-checksum'))!);
    hidden.id = 'loss-coverage-hidden-test';
    hidden.steps.find((step) => step.id === 'udp.loss')!.when = { fault: 'fault.link.loss', active: false };
    issues = validateScenario(hidden, { runFaults: true });
    expect(issues.some((i) => i.level === 'error' && i.message.includes('Active loss fault has no visible explanation step'))).toBe(true);
  });

  it('UDP explanation steps anchor on UDP packet events with focus fields present', async () => {
    const sc = structuredClone((await loadScenario('l4.udp', 'udp.ports-checksum'))!);
    const stepIds = ['udp.header', 'udp.checksum', 'udp.demux', 'udp.ip-frag'];
    for (const opts of [{}, { faultOverrides: { 'fault.link.loss': true } }]) {
      const tl = runScenario(sc, opts);
      for (const id of stepIds) {
        const step = sc.steps.find((s) => s.id === id)!;
        const ev = eventsForStep(tl, step.bind, { strict: true });
        expect(ev, id).toBeTruthy();
        const st = stateAt(tl, ev!.t);
        for (const focus of step.focus) {
          if (focus.type !== 'field') continue;
          const present = Object.values(st.packets).some((pkt) => pkt.layers.some((layer) => layer.fields.some((field) => field.id === focus.id)));
          expect(present, `${id}.${focus.id}@${ev!.t}`).toBe(true);
        }
      }
    }
  });

  it('field markup references must exist in the scenario timeline', async () => {
    const sc = structuredClone((await loadScenario('l4.tcp', 'tcp.retransmit'))!);
    sc.id = 'dead-field-ref-test';
    const step = sc.steps.find((s) => s.id === 'rto.loss')!;
    step.body.zh += ' [[field:udp.dstPort]]';
    const issues = validateScenario(sc);
    expect(issues.some((i) => i.level === 'error' && i.where.includes('rto.loss') && i.message.includes('Unknown field: udp.dstPort'))).toBe(true);
  });

  it('every scenario has bilingual localized strings, rfc citations and no placeholders', async () => {
    const chapters = await loadAllChapters();
    const bad = /TODO|待补充|\bxxx\b/i;
    for (const { chapter } of chapters) {
      for (const sc of chapter.scenarios) {
        expect(sc.rfcRefs.length).toBeGreaterThan(0);
        for (const ref of sc.rfcRefs) expect(ref).toMatch(/^(RFC \d{1,4}( §[A-Za-z0-9.\-]+)?|IEEE 802\.[0-9A-Za-z\-]+.*)$/);
        for (const step of sc.steps) {
          expect(step.title.zh.trim().length).toBeGreaterThan(0);
          expect(step.title.en.trim().length).toBeGreaterThan(0);
          expect(step.body.zh.trim().length).toBeGreaterThan(0);
          expect(step.body.en.trim().length).toBeGreaterThan(0);
          expect(JSON.stringify(step)).not.toMatch(bad);
        }
        expect(JSON.stringify(sc)).not.toMatch(bad);
      }
    }
  });
});
