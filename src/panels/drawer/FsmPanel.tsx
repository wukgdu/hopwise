import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import {
  simState, selectedNode, selectedMachine, setSelectedMachine, highlight, setHighlight,
} from '../../app/store.ts';
import { pick, t } from '../../i18n/lang.ts';
import { stateMachines } from '../../engine/defs.ts';
import type { StateMachineInstance, TransitionDef } from '../../engine/types.ts';

interface MachineRef {
  nodeId: string;
  nodeLabel: string;
  key: string;
  inst: StateMachineInstance;
  defKey?: string;
}

function machineDefKey(key: string): string | undefined {
  if (stateMachines[key]) return key;
  for (const k of Object.keys(stateMachines)) {
    if (key.startsWith(k + ':')) return k;
  }
  return undefined;
}

const STATE_POSITIONS = (n: number): Array<{ x: number; y: number }> => {
  const cx = 240, cy = 185;
  if (n <= 1) return [{ x: cx, y: cy }];
  if (n <= 6) {
    const r = n <= 4 ? 100 : 125;
    return Array.from({ length: n }, (_, i) => {
      const a = (-Math.PI / 2) + (i * 2 * Math.PI) / n;
      return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
    });
  }
  const cols = n <= 8 ? 4 : 4;
  const rows = Math.ceil(n / cols);
  const out: Array<{ x: number; y: number }> = [];
  const w = 380, h = 250;
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    out.push({
      x: 55 + (c * w) / Math.max(1, cols - 1),
      y: 55 + (r * h) / Math.max(1, rows - 1),
    });
  }
  return out;
};

export default function FsmPanel() {
  const [selectedEdge, setSelectedEdge] = createSignal<TransitionDef | undefined>();
  const [selectedStateName, setSelectedStateName] = createSignal<string | undefined>();
  const [zoom, setZoom] = createSignal(1);
  const [pan, setPan] = createSignal({ x: 0, y: 0 });
  const [dragging, setDragging] = createSignal(false);
  let didDrag = false;
  let dragStart = { x: 0, y: 0, panX: 0, panY: 0, pointerId: -1 };
  const FSM_W = 480;
  const FSM_H = 370;

  function resetView() { setZoom(1); setPan({ x: 0, y: 0 }); }

  function svgPoint(e: { clientX: number; clientY: number }, svg: SVGSVGElement): { x: number; y: number } {
    if (typeof svg.createSVGPoint === 'function' && svg.getScreenCTM()) {
      const pt = svg.createSVGPoint();
      pt.x = e.clientX; pt.y = e.clientY;
      const p = pt.matrixTransform(svg.getScreenCTM()!.inverse());
      return { x: p.x, y: p.y };
    }
    const rect = svg.getBoundingClientRect();
    const ratio = Math.min(rect.width / FSM_W, rect.height / FSM_H) || 1;
    return { x: (e.clientX - rect.left) / ratio, y: (e.clientY - rect.top) / ratio };
  }

  function zoomAt(pos: { x: number; y: number }, next: number) {
    const old = zoom();
    const clamped = Math.max(0.35, Math.min(4, next));
    if (clamped === old) return;
    const cur = pan();
    setPan({ x: pos.x - (pos.x - cur.x) * (clamped / old), y: pos.y - (pos.y - cur.y) * (clamped / old) });
    setZoom(clamped);
  }

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    // 只在空白画布上拖动平移；状态节点与迁移线保持可点击
    if ((e.target as Element | null)?.closest?.('[data-fsm-hit]')) return;
    didDrag = false;
    dragStart = { x: e.clientX, y: e.clientY, panX: pan().x, panY: pan().y, pointerId: e.pointerId };
    (e.currentTarget as SVGSVGElement).setPointerCapture?.(e.pointerId);
  }

  function onPointerMove(e: PointerEvent) {
    if (dragStart.pointerId !== e.pointerId) return;
    const dx = e.clientX - dragStart.x;
    const dy = e.clientY - dragStart.y;
    if (!didDrag && Math.hypot(dx, dy) > 3) { didDrag = true; setDragging(true); }
    if (!didDrag) return;
    const svg = e.currentTarget as SVGSVGElement;
    const rect = svg.getBoundingClientRect();
    const ratio = Math.min(rect.width / FSM_W, rect.height / FSM_H) || 1;
    const z = zoom();
    setPan({ x: dragStart.panX + dx / (ratio * z), y: dragStart.panY + dy / (ratio * z) });
  }

  function onPointerUp(e: PointerEvent) {
    if (dragStart.pointerId !== e.pointerId) return;
    dragStart.pointerId = -1;
    setDragging(false);
    (e.currentTarget as SVGSVGElement).releasePointerCapture?.(e.pointerId);
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const svg = e.currentTarget as SVGSVGElement;
    const pos = svgPoint(e, svg);
    zoomAt(pos, zoom() * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
  }

  const machines = createMemo<MachineRef[]>(() => {
    const st = simState();
    if (!st) return [];
    const out: MachineRef[] = [];
    for (const node of Object.values(st.nodes)) {
      for (const [key, inst] of Object.entries(node.machines)) {
        out.push({ nodeId: node.id, nodeLabel: node.label, key, inst, defKey: machineDefKey(key) });
      }
    }
    return out;
  });

  const activeRef = createMemo<MachineRef | undefined>(() => {
    const list = machines();
    if (list.length === 0) return undefined;
    const sel = selectedMachine();
    if (sel && sel.includes('|')) {
      const [nodeId, ...rest] = sel.split('|');
      const key = rest.join('|');
      const found = list.find((m) => m.nodeId === nodeId && m.key === key);
      if (found) return found;
    }
    if (sel) {
      const found = list.find((m) => m.key === sel && m.nodeId === selectedNode()) ?? list.find((m) => m.key === sel);
      if (found) return found;
    }
    const h = highlight();
    if (h?.type === 'state') {
      const found = list.find((m) => m.key === h.machine || m.defKey === h.machine);
      if (found) return found;
    }
    const byNode = list.find((m) => m.nodeId === selectedNode());
    return byNode ?? list[0];
  });

  const def = createMemo(() => {
    const ref = activeRef();
    if (!ref?.defKey) return undefined;
    return stateMachines[ref.defKey];
  });

  createEffect(
    () => {
      const ref = activeRef();
      return ref ? `${ref.nodeId}|${ref.key}` : '';
    },
    () => { resetView(); },
  );

  const activeHighlightState = createMemo(() => {
    const h = highlight();
    const ref = activeRef();
    if (h?.type === 'state' && ref && (h.machine === ref.key || h.machine === ref.defKey || h.machine === `${ref.nodeId}|${ref.key}`)) return h.state;
    return undefined;
  });

  function selectInstance(ref: MachineRef) {
    setSelectedMachine(`${ref.nodeId}|${ref.key}`);
    setSelectedEdge(undefined);
    setSelectedStateName(undefined);
    setHighlight(null);
  }

  function clickState(name: string) {
    if (didDrag) return;
    const ref = activeRef();
    if (!ref) return;
    setSelectedStateName(name);
    setSelectedEdge(undefined);
    setHighlight({ type: 'state', machine: ref.key, state: name, nodeId: ref.nodeId });
  }

  function clickEdge(tr: TransitionDef) {
    if (didDrag) return;
    setSelectedEdge(tr);
    setSelectedStateName(undefined);
  }

  const stateInfo = createMemo(() => {
    const d = def();
    const name = selectedStateName();
    if (!d || !name) return undefined;
    return d.states.find((s) => s.name === name);
  });

  const edgeInfo = createMemo(() => selectedEdge());

  return (
    <div>
      <Show when={machines().length > 0} fallback={<div class="stage-empty">{t('noStateMachine')}</div>}>
        <div class="fsm-list">
          <For each={machines()}>
            {(m) => (
              <button
                class="btn small"
                style={{ 'border-color': activeRef()?.nodeId === m.nodeId && activeRef()?.key === m.key ? 'var(--primary)' : undefined }}
                onClick={() => selectInstance(m)}
              >
                {m.nodeLabel} · {m.key}
              </button>
            )}
          </For>
        </div>
        <Show when={activeRef() && def()} fallback={
          <Show when={activeRef()}>
            <div class="fsm-info">
              <div><strong>{t('currentState')}:</strong> {activeRef()!.inst.current}</div>
              <div class="row-meta">{t('noStateMachine')} (definition)</div>
            </div>
          </Show>
        }>
          {(d) => {
            const states = () => d().states;
            const positions = () => STATE_POSITIONS(states().length);
            const posByName = (name: string) => {
              const i = states().findIndex((s) => s.name === name);
              return positions()[i] ?? { x: 240, y: 185 };
            };
            const traversed = (tr: TransitionDef) => {
              const ref = activeRef();
              if (!ref) return false;
              return ref.inst.history.some((h) => h.from === tr.from && h.to === tr.to);
            };
            const isCurrent = (name: string) => activeRef()?.inst.current === name || activeHighlightState() === name;
            return (
              <>
                <div class="inspector-head">
                  <span class="badge">{activeRef()!.nodeLabel}</span>
                  <span class="mono-cell">{activeRef()!.key}</span>
                  <span>{t('currentState')}: <strong>{activeRef()!.inst.current}</strong></span>
                </div>
                <div class="inspector-head">
                  <span class="legend-item"><span class="legend-swatch" style={{ border: '2px solid var(--primary)' }} /> {t('stateCurrent')}</span>
                  <span class="legend-item"><span class="legend-swatch" style={{ border: '2.5px solid var(--text-muted)' }} /> {t('traversed')}</span>
                  <span class="legend-item"><span class="legend-swatch" style={{ border: '1px dashed var(--border)' }} /> {t('untraversed')}</span>
                </div>
                <div class="fsm-toolbar">
                  <button class="icon-btn" title={t('zoomOut')} aria-label={t('zoomOut')} onClick={() => zoomAt({ x: FSM_W / 2, y: FSM_H / 2 }, zoom() / 1.2)}>－</button>
                  <span class="badge" style={{ 'align-self': 'center' }}>{Math.round(zoom() * 100)}%</span>
                  <button class="icon-btn" title={t('zoomIn')} aria-label={t('zoomIn')} onClick={() => zoomAt({ x: FSM_W / 2, y: FSM_H / 2 }, zoom() * 1.2)}>＋</button>
                  <button class="icon-btn" title={t('fitView')} aria-label={t('fitView')} onClick={resetView}>⤢</button>
                </div>
                <svg
                  class="fsm-canvas"
                  viewBox={`0 0 ${FSM_W} ${FSM_H}`}
                  role="img"
                  aria-label={pick(d().name)}
                  style={{ cursor: dragging() ? 'grabbing' : 'grab' }}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  onWheel={onWheel}
                >
                  <defs>
                    <marker id="fsm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--text-muted)" />
                    </marker>
                    <marker id="fsm-arrow-active" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--text)" />
                    </marker>
                  </defs>
                  <g transform={`translate(${pan().x},${pan().y}) scale(${zoom()})`}>
                  <For each={d().transitions}>
                    {(tr) => {
                      const a = () => posByName(tr.from);
                      const b = () => posByName(tr.to);
                      const active = () => traversed(tr);
                      const mx = () => (a().x + b().x) / 2;
                      const my = () => (a().y + b().y) / 2;
                      const dx = () => b().x - a().x;
                      const dy = () => b().y - a().y;
                      const len = () => Math.max(1, Math.hypot(dx(), dy()));
                      const ux = () => dx() / len();
                      const uy = () => dy() / len();
                      const sx = () => a().x + ux() * 46;
                      const sy = () => a().y + uy() * 18;
                      const ex = () => b().x - ux() * 46;
                      const ey = () => b().y - uy() * 18;
                      return (
                        <g data-fsm-hit="edge">
                          <line
                            x1={a().x} y1={a().y} x2={b().x} y2={b().y}
                            stroke="transparent" stroke-width="12"
                            style={{ cursor: 'pointer' }}
                            onClick={(e) => { e.stopPropagation(); clickEdge(tr); }}
                          />
                          <line
                            x1={sx()} y1={sy()} x2={ex()} y2={ey()}
                            stroke={selectedEdge() === tr ? 'var(--highlight)' : active() ? 'var(--text)' : 'var(--text-muted)'}
                            stroke-width={active() ? 2.5 : 1}
                            stroke-dasharray={active() ? undefined : '4 3'}
                            marker-end={active() ? 'url(#fsm-arrow-active)' : 'url(#fsm-arrow)'}
                            opacity={active() ? 1 : 0.65}
                            style={{ cursor: 'pointer' }}
                            onClick={(e) => { e.stopPropagation(); clickEdge(tr); }}
                          />
                          <title>{`${tr.from} → ${tr.to}: ${pick(tr.condition)}`}</title>
                          <Show when={mx() > 0 && my() > 0}>
                            <circle cx={mx()} cy={my()} r="4" fill="var(--surface)" stroke="var(--border)" opacity="0.01" />
                          </Show>
                        </g>
                      );
                    }}
                  </For>
                  <For each={states()}>
                    {(s, i) => {
                      const p = () => positions()[i()] ?? { x: 240, y: 185 };
                      const cur = () => isCurrent(s.name);
                      const visited = () => activeRef()?.inst.history.some((h) => h.to === s.name || h.from === s.name) || activeRef()?.inst.current === s.name;
                      return (
                        <g
                          data-fsm-hit="state"
                          transform={`translate(${p().x},${p().y})`}
                          style={{ cursor: 'pointer' }}
                          onClick={(e) => { e.stopPropagation(); clickState(s.name); }}
                        >
                          <rect
                            x="-48" y="-14" width="96" height="28" rx="8"
                            fill="var(--surface)"
                            stroke={cur() ? 'var(--primary)' : visited() ? 'var(--success)' : 'var(--border)'}
                            stroke-width={cur() ? 2.5 : 1.25}
                          />
                          <text x="0" y="4" text-anchor="middle" font-size="12" font-family="var(--font-mono)" fill="var(--text)">
                            {s.name}
                          </text>
                          <title>{`${s.name}: ${pick(s.desc)} (${s.rfc})`}</title>
                        </g>
                      );
                    }}
                  </For>
                  </g>
                </svg>
                <Show when={stateInfo()}>
                  {(info) => (
                    <div class="fsm-info">
                      <div><strong>{info().name}</strong> <span class="badge">{info().rfc}</span></div>
                      <div>{pick(info().desc)}</div>
                    </div>
                  )}
                </Show>
                <Show when={edgeInfo()}>
                  {(tr) => (
                    <div class="fsm-info">
                      <div><strong>{tr().from} → {tr().to}</strong> <span class="badge">{tr().rfc}</span></div>
                      <div><strong>{t('condition')}:</strong> {pick(tr().condition)}</div>
                      <div><strong>{t('actions')}:</strong> {pick(tr().actions)}</div>
                    </div>
                  )}
                </Show>
              </>
            );
          }}
        </Show>
      </Show>
    </div>
  );
}
