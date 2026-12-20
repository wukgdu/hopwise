import { describe, expect, it } from 'bun:test';
import { loadScenario } from '../../src/content/catalog.ts';
import { isStepVisible } from '../../src/engine/stepCondition.ts';

describe('step visibility conditions', () => {
  it('hides LACP active-only steps in passive mode', async () => {
    const sc = (await loadScenario('l2.lacp', 'lacp.negotiate'))!;
    const pdu = sc.steps.find((s) => s.id === 'lacp.pdu')!;
    const attached = sc.steps.find((s) => s.id === 'lacp.attached')!;
    const negotiating = sc.steps.find((s) => s.id === 'lacp.negotiating')!;
    expect(isStepVisible(pdu, sc)).toBe(true);
    expect(isStepVisible(attached, sc)).toBe(true);
    expect(isStepVisible(negotiating, sc)).toBe(true);
    expect(isStepVisible(pdu, sc, { params: { 'lacp.mode': 'passive' } })).toBe(false);
    expect(isStepVisible(attached, sc, { params: { 'lacp.mode': 'passive' } })).toBe(false);
    expect(isStepVisible(negotiating, sc, { params: { 'lacp.mode': 'passive' } })).toBe(true);
    // A param-kind fault can override the effective visibility value.
    expect(isStepVisible(pdu, sc, { faults: { 'fault.link.down': true } })).toBe(true);
  });

  it('hides steps when destructive fault events disappear', async () => {
    const sc = (await loadScenario('l4.tcp', 'tcp.retransmit'))!;
    const ack = sc.steps.find((s) => s.id === 'rto.ack')!;
    expect(isStepVisible(ack, sc)).toBe(true);
    expect(isStepVisible(ack, sc, { faults: { 'fault.link.down': true } })).toBe(false);
  });
});
