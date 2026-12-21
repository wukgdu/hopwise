import { describe, expect, it } from 'bun:test';
import { loadAllChapters, loadScenario } from '../../src/content/catalog.ts';
import { runScenario } from '../../src/engine/sim.ts';
import { eventLinkId, eventPacketId, eventSummary } from '../../src/app/eventSummary.ts';
import { setScenario, setTimeline, setTime, nextEvent, currentEventId, selectedPacket, highlight } from '../../src/app/store.ts';

describe('event summary and event-following selection', () => {
  it('distinguishes flood copies by egress port, link and packet id', async () => {
    const sc = (await loadScenario('l2.ethernet', 'ethernet.mac-flood'))!;
    const tl = runScenario(sc);
    const ev8 = tl.events[7];
    const ev9 = tl.events[8];
    expect(eventSummary(ev8, sc)).toContain('S1·p2 → PC-B');
    expect(eventSummary(ev8, sc)).toContain('L-B');
    expect(eventSummary(ev8, sc)).toContain('p-1-p2');
    expect(eventSummary(ev9, sc)).toContain('S1·p3 → PC-C');
    expect(eventSummary(ev9, sc)).toContain('L-C');
    expect(eventSummary(ev9, sc)).toContain('p-1-p3');
    expect(eventPacketId(ev8)).toBe('p-1-p2');
    expect(eventPacketId(ev9)).toBe('p-1-p3');
    expect(eventLinkId(ev8)).toBe('L-B');
    expect(eventLinkId(ev9)).toBe('L-C');
    expect(eventSummary(ev8, sc)).toContain('网络发送');
    expect(eventSummary(ev9, sc)).not.toContain('net.tx');
  });

  it('describes every event kind in Chinese without raw event-kind tokens', async () => {
    const chapters = await loadAllChapters();
    const seen = new Set<string>();
    for (const { chapter } of chapters) {
      for (const sc of chapter.scenarios) {
        const tl = runScenario(sc);
        for (const ev of tl.events) {
          if (seen.has(ev.kind)) continue;
          seen.add(ev.kind);
          const summary = eventSummary(ev, sc);
          expect(summary, ev.kind).not.toMatch(/\b(?:app|net|table|proto|explain)\.[a-z]/);
        }
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(12);
  });

  it('keeps the packet inspector selection in sync when stepping same-timestamp events', async () => {
    const sc = (await loadScenario('l2.ethernet', 'ethernet.mac-flood'))!;
    const tl = runScenario(sc);
    setScenario(sc);
    setTimeline(tl);
    setTime(10, tl.events[7].id);
    expect(currentEventId()).toBe(tl.events[7].id);
    expect(selectedPacket()).toBe('p-1-p2');
    expect(highlight()).toEqual({ type: 'packet', id: 'p-1-p2' });
    nextEvent();
    expect(currentEventId()).toBe(tl.events[8].id);
    expect(selectedPacket()).toBe('p-1-p3');
    expect(highlight()).toEqual({ type: 'packet', id: 'p-1-p3' });
  });
});
