import { createMemo, createSignal, flush } from 'solid-js';
import type { ChapterId, EventKind, FocusRef, Lang, ProtoId, Scenario, SimState, TableKind, Timeline } from '../engine/types.ts';
import { catalog, loadChapter, loadScenario } from '../content/catalog.ts';
import { runScenario } from '../engine/sim.ts';
import { adjacentEvent, eventCountAt, eventsForStep, stateAt } from '../engine/timeline.ts';
import { isStepVisible } from '../engine/stepCondition.ts';
import { lang, setLang, toggleLang } from '../i18n/lang.ts';
import { eventPacketId } from './eventSummary.ts';

export type Highlight =
  | { type: 'field'; id: string; packetId?: string }
  | { type: 'row'; table: TableKind; id: string; nodeId?: string }
  | { type: 'state'; machine: string; state: string; nodeId?: string }
  | { type: 'node'; id: string }
  | { type: 'link'; id: string }
  | { type: 'packet'; id: string }
  | { type: 'layer'; proto: ProtoId; packetId?: string };

export const [sidebarCollapsed, setSidebarCollapsed] = createSignal(false);
export const [paramsOpen, setParamsOpen] = createSignal(false);
export const [faultsOpen, setFaultsOpen] = createSignal(false);

function initialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem('hopwise.theme');
    if (saved === 'light' || saved === 'dark') return saved;
    if (typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch { /* ignore */ }
  return 'light';
}

export const [theme, setThemeSignal] = createSignal<'light' | 'dark'>(initialTheme());
function applyTheme(t: 'light' | 'dark') {
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = t;
}
applyTheme(theme());
export function toggleTheme(): void {
  const next = theme() === 'light' ? 'dark' : 'light';
  setThemeSignal(next);
  applyTheme(next);
  try { localStorage.setItem('hopwise.theme', next); } catch { /* ignore */ }
}

export const [loading, setLoading] = createSignal(true);
export const [chapterId, setChapterId] = createSignal<ChapterId | undefined>();
export const [scenario, setScenario] = createSignal<Scenario | undefined>();
export const [timeline, setTimeline] = createSignal<Timeline | undefined>();
export const [paramValues, setParamValues] = createSignal<Record<string, number | string | boolean>>({});
export const [faultValues, setFaultValues] = createSignal<Record<string, boolean>>({});
export const [time, setTimeSignal] = createSignal(0);
export const [playing, setPlaying] = createSignal(false);
export const [speed, setSpeed] = createSignal(1);
export const [stepIndex, setStepIndex] = createSignal(0);
export const [currentEventId, setCurrentEventId] = createSignal<string | undefined>();
export const [highlight, setHighlightSignal] = createSignal<Highlight | null>(null);
export const [selectedPacket, setSelectedPacket] = createSignal<string | undefined>();
export const [selectedNode, setSelectedNode] = createSignal<string | undefined>();
export const [selectedTableKind, setSelectedTableKind] = createSignal<TableKind | undefined>();
export const [selectedMachine, setSelectedMachine] = createSignal<string | undefined>();
const [nodePinned, setNodePinned] = createSignal(false);
const [tablePinned, setTablePinned] = createSignal(false);

export function userSelectNode(id: string): void {
  setNodePinned(true);
  setSelectedNode(id);
}
export function userSelectTable(kind: TableKind): void {
  setTablePinned(true);
  setSelectedTableKind(kind);
}
export const [drawerTab, setDrawerTab] = createSignal<'inspector' | 'tables' | 'fsm'>('inspector');
export const [drawerCollapsed, setDrawerCollapsed] = createSignal(false);
export const [drawerHeight, setDrawerHeight] = createSignal(46); // percent of center column
export const [scenarioList, setScenarioList] = createSignal<Array<{ chapterId: ChapterId; scenarios: Scenario[] }>>([]);
// chapter metadata for catalog is static; lazily initialized when loadChapter called

export const simState = createMemo<SimState | undefined>(() => {
  const tl = timeline();
  if (!tl) return undefined;
  return stateAt(tl, time());
});

export const currentEvent = createMemo(() => {
  const tl = timeline();
  if (!tl) return undefined;
  const id = currentEventId();
  if (id) {
    const ev = tl.events.find((e) => e.id === id);
    if (ev && ev.t <= time() + 1e-6) return ev;
  }
  const k = eventCountAt(tl, time());
  return k > 0 ? tl.events[k - 1] : undefined;
});

export const visibleSteps = createMemo(() => {
  const sc = scenario();
  if (!sc) return [];
  return sc.steps.filter((step) => isStepVisible(step, sc, { params: paramValues(), faults: faultValues() }));
});

export const stepTimes = createMemo<number[]>(() => {
  const tl = timeline();
  if (!tl) return [];
  return visibleSteps().map((step) => {
    const ev = eventsForStep(tl, step.bind);
    return ev ? ev.t : 0;
  });
});

export const activeStep = createMemo(() => {
  const steps = visibleSteps();
  if (!steps.length) return undefined;
  return steps[Math.min(Math.max(stepIndex(), 0), steps.length - 1)];
});

export function stepForTime(t: number): number {
  const times = stepTimes();
  if (times.length === 0) return 0;
  let idx = 0;
  for (let i = 0; i < times.length; i++) {
    if (times[i] <= t + 1e-6) idx = i;
    else break;
  }
  return idx;
}

export function clearHighlight(): void {
  setHighlightSignal(null);
}

export function setHighlight(h: Highlight | null): void {
  setHighlightSignal(h);
  if (h?.type === 'packet') setSelectedPacket(h.id);
  if (h?.type === 'field' && h.packetId) setSelectedPacket(h.packetId);
  if (h?.type === 'layer' && h.packetId) setSelectedPacket(h.packetId);
  if (h?.type === 'row') {
    setSelectedTableKind(h.table);
    if (h.nodeId) setSelectedNode(h.nodeId);
  }
  if (h?.type === 'state') setSelectedMachine(h.machine);
}

export function lastEventAtOrBefore(t: number, tl: Timeline | undefined): string | undefined {
  if (!tl) return undefined;
  const k = eventCountAt(tl, t);
  return k > 0 ? tl.events[k - 1].id : undefined;
}

export function setTime(t: number, explicitEventId?: string): void {
  const tl = timeline();
  if (!tl) return;
  const clamped = Math.max(0, Math.min(tl.duration, t));
  const prevEvId = currentEventId();
  const evId = explicitEventId ?? lastEventAtOrBefore(clamped, tl);
  setTimeSignal(clamped);
  setCurrentEventId(evId);
  setStepIndex(stepForTime(clamped));
  const ev = evId ? tl.events.find((e) => e.id === evId) : currentEvent();
  if (evId !== prevEvId) {
    const pid = eventPacketId(ev);
    setSelectedPacket(pid);
    setHighlightSignal(pid ? { type: 'packet', id: pid } : null);
  }
  const nodeIds = scenario()?.topology.nodes.map((n) => n.id) ?? [];
  if (!nodePinned() && ev?.node && nodeIds.includes(ev.node)) setSelectedNode(ev.node);
  else if (!selectedNode() || !nodeIds.includes(selectedNode()!)) setSelectedNode(nodeIds[0]);
  if (!tablePinned() && ev?.table?.kind) setSelectedTableKind(ev.table.kind);
}

export function goToStep(i: number): void {
  const sc = scenario();
  const tl = timeline();
  const steps = visibleSteps();
  if (!sc || !tl || steps.length === 0) return;
  const idx = Math.max(0, Math.min(steps.length - 1, i));
  setStepIndex(idx);
  const step = steps[idx];
  const ev = eventsForStep(tl, step.bind);
  if (ev) {
    setTime(ev.t, ev.id);
    setStepIndex(idx);
  }
  if (step.drawer) {
    setDrawerTab(step.drawer);
    setDrawerCollapsed(false);
  }
  // if step has focus on a packet/field etc., keep selection loop? Panels respond to focus clicks; step change updates step body only.
  flush();
}

export function nextStep(): void { goToStep(stepIndex() + 1); }
export function prevStep(): void { goToStep(stepIndex() - 1); }

export function nextEvent(): void {
  const tl = timeline();
  if (!tl) return;
  const ev = adjacentEvent(tl, currentEventId(), time(), 1);
  if (!ev) return;
  setPlaying(false);
  setTime(ev.t, ev.id);
  flush();
}

export function prevEvent(): void {
  const tl = timeline();
  if (!tl) return;
  const ev = adjacentEvent(tl, currentEventId(), time(), -1);
  if (!ev) return;
  setPlaying(false);
  setTime(ev.t, ev.id);
  flush();
}

let rafHandle: number | undefined;
let lastFrameTs: number | undefined;

function tick(ts: number) {
  if (!playing()) { rafHandle = undefined; lastFrameTs = undefined; return; }
  const tl = timeline();
  if (!tl) { setPlaying(false); rafHandle = undefined; return; }
  if (lastFrameTs === undefined) lastFrameTs = ts;
  const dt = Math.min(100, ts - lastFrameTs) * speed();
  lastFrameTs = ts;
  let next = time() + dt;
  if (next >= tl.duration) {
    next = tl.duration;
    setTime(next);
    setPlaying(false);
    rafHandle = undefined;
    lastFrameTs = undefined;
    return;
  }
  setTime(next);
  rafHandle = requestAnimationFrame(tick);
}

export function setPlayingState(play: boolean): void {
  if (play) {
    const tl = timeline();
    if (!tl) return;
    if (time() >= tl.duration - 0.001) setTime(0);
    setPlaying(true);
    if (typeof requestAnimationFrame !== 'undefined' && rafHandle === undefined) {
      lastFrameTs = undefined;
      rafHandle = requestAnimationFrame(tick);
    }
  } else {
    setPlaying(false);
    if (rafHandle !== undefined && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(rafHandle);
    rafHandle = undefined;
    lastFrameTs = undefined;
  }
}

export function togglePlay(): void {
  setPlayingState(!playing());
  flush();
}

export function resetPlayerForTimeline(): void {
  setPlayingState(false);
  setTimeSignal(0);
  setStepIndex(0);
  setCurrentEventId(undefined);
  setHighlightSignal(null);
  setSelectedPacket(undefined);
  setSelectedMachine(undefined);
  setNodePinned(false);
  setTablePinned(false);
  const sc = scenario();
  const tl = timeline();
  if (sc) {
    const firstNode = sc.topology.nodes[0]?.id;
    setSelectedNode(firstNode);
    if (tl) {
      const ev = eventsForStep(tl, visibleSteps()[0]?.bind ?? {});
      if (ev) {
        setTimeSignal(ev.t);
        setCurrentEventId(ev.id);
        setStepIndex(stepForTime(ev.t));
        setSelectedPacket(eventPacketId(ev));
        if (ev.node && sc.topology.nodes.some((n) => n.id === ev.node)) setSelectedNode(ev.node);
      }
      const ev0 = ev ?? tl.events[tl.events.length - 1];
      if (ev0?.table?.kind) setSelectedTableKind(ev0.table.kind);
      else setSelectedTableKind(undefined);
    }
  }
}

export function rerun(): void {
  const sc = scenario();
  if (!sc) return;
  const prevTime = time();
  const wasPlaying = playing();
  const tl = runScenario(sc, { params: { ...paramValues() }, faultOverrides: { ...faultValues() } });
  setTimeline(tl);
  setCurrentEventId(undefined);
  flush();
  // Keep the current playback position when parameters/faults are re-run.
  const t = Math.max(0, Math.min(tl.duration, prevTime));
  setTime(t);
  flush();
  if (wasPlaying && t < tl.duration - 0.001) setPlayingState(true);
  else if (wasPlaying) setPlayingState(false);
}

/** Live slider drag preview: update displayed value without re-running the simulation. */
export function setParamDraft(id: string, value: number | string | boolean): void {
  setParamValues((prev) => ({ ...prev, [id]: value }));
}

export function setParam(id: string, value: number | string | boolean): void {
  setParamValues((prev) => ({ ...prev, [id]: value }));
  flush();
  rerun();
}

export function toggleFault(id: string, active: boolean): void {
  setFaultValues((prev) => ({ ...prev, [id]: active }));
  flush();
  rerun();
}

export function resetParamsAndFaults(): void {
  const sc = scenario();
  if (!sc) return;
  const defaults: Record<string, number | string | boolean> = {};
  for (const p of sc.params) defaults[p.id] = p.default;
  setParamValues(defaults);
  setFaultValues({});
  flush();
  rerun();
}

export async function selectScenarioById(chapter: ChapterId, scenarioId: string | undefined, updateRoute = true): Promise<void> {
  setLoading(true);
  setPlayingState(false);
  setHighlightSignal(null);
  try {
    const mod = await loadChapter(chapter);
    const listEntry = scenarioList().find((x) => x.chapterId === chapter);
    if (!listEntry) setScenarioList((prev) => [...prev, { chapterId: chapter, scenarios: mod.scenarios }]);
    const sc = mod.scenarios.find((s) => s.id === scenarioId) ?? mod.scenarios[0];
    if (!sc) { setLoading(false); return; }
    setChapterId(chapter);
    setScenario(sc);
    const defaults: Record<string, number | string | boolean> = {};
    for (const p of sc.params) defaults[p.id] = p.default;
    setParamValues(defaults);
    setFaultValues({});
    setDrawerTab('inspector');
    setDrawerCollapsed(false);
    const tl = runScenario(sc);
    setTimeline(tl);
    flush();
    resetPlayerForTimeline();
    if (updateRoute && typeof location !== 'undefined') {
      const hash = `#/${chapter}/${sc.id}`;
      if (location.hash !== hash) history.replaceState(null, '', hash);
    }
    setLoading(false);
    flush();
  } catch (e) {
    console.error(e);
    setLoading(false);
  }
}

export async function ensureChapterList(chapter: ChapterId): Promise<void> {
  if (scenarioList().some((x) => x.chapterId === chapter)) return;
  try {
    const mod = await loadChapter(chapter);
    setScenarioList((prev) => [...prev, { chapterId: chapter, scenarios: mod.scenarios }]);
  } catch (e) { console.error(e); }
}

export function parseRoute(): { chapter: ChapterId; scenario?: string } {
  const hash = (typeof location !== 'undefined' ? location.hash : '').replace(/^#\/?/, '');
  const path = hash || (typeof location !== 'undefined' ? location.pathname.replace(/^\//, '') : '');
  const [chapter, scen] = path.split('/');
  const found = catalog.find((c) => c.id === chapter);
  if (found) return { chapter: found.id, scenario: scen || undefined };
  return { chapter: catalog[0].id, scenario: undefined };
}

let initDone = false;
export async function initApp(): Promise<void> {
  if (initDone) return;
  initDone = true;
  const { chapter, scenario: scen } = parseRoute();
  // load first chapter (and any chapter in URL)
  await ensureChapterList(chapter);
  await selectScenarioById(chapter, scen, false);
}

export { catalog, loadChapter, loadScenario, lang, setLang, toggleLang };
export type { Lang, Timeline, Scenario };
