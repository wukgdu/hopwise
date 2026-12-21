import { createEffect, createMemo, For, Show } from 'solid-js';
import { Tooltip } from '@kobalte/core/tooltip';
import {
  scenario, activeStep, stepIndex, nextStep, prevStep, highlight, setHighlight, clearHighlight,
  setDrawerTab, setDrawerCollapsed, setSelectedPacket, setSelectedNode, setSelectedTableKind,
  setSelectedMachine, simState, currentEvent, selectedPacket, selectedNode, drawerTab, timeline,
  userSelectNode, userSelectTable, paramValues, faultValues, visibleSteps, time, setTime,
} from '../../app/store.ts';
import { lang, pick, t } from '../../i18n/lang.ts';
import { glossaryMap } from '../../i18n/glossary.ts';
import { packetDefs, protocolDefs } from '../../engine/defs.ts';
import { protoMeta, tableKindLabels } from '../../i18n/labels.ts';
import { findPacketTimeTarget, findRowTimeTarget, findStateTimeTarget } from '../../app/focusTarget.ts';
import type { FocusRef, Localized, ProtoId, TableKind } from '../../engine/types.ts';

const MARKUP_RE = /\[\[(term|field|row|state|node|link|packet|param|mtu|fragmax):([^\]|]+)(?:\|([^\]]+))?\]\]/g;

function effectiveParamValue(id: string): number | string | boolean | undefined {
  const sc = scenario();
  let value: number | string | boolean | undefined = paramValues()[id] ?? sc?.params.find((p) => p.id === id)?.default;
  for (const f of sc?.faults ?? []) {
    if (faultValues()[f.id] && f.kind === 'param' && f.target === id) value = f.value ?? true;
  }
  return value;
}

function effectiveLinkMtu(id: string): number {
  const sc = scenario();
  let mtu = sc?.topology.links.find((l) => l.id === id)?.mtu ?? 1500;
  for (const f of sc?.faults ?? []) {
    if (faultValues()[f.id] && f.kind === 'mtu' && f.target === id) mtu = Number(f.value ?? mtu);
  }
  return mtu;
}

function formatParamValue(v: number | string | boolean | undefined, l: 'zh' | 'en'): string {
  if (typeof v === 'boolean') return l === 'zh' ? (v ? '开' : '关') : (v ? 'on' : 'off');
  return v === undefined ? '?' : String(v);
}

function fieldDisplayName(id: string, l: 'zh' | 'en'): string {
  for (const def of Object.values(packetDefs)) {
    const f = def.fields.find((x) => x.id === id);
    if (f) return f.name[l];
  }
  return id;
}

function findPacketWithField(fieldId: string): string | undefined {
  const st = simState();
  if (!st) return undefined;
  const pref = selectedPacket();
  if (pref && st.packets[pref]?.layers.some((l) => l.fields.some((f) => f.id === fieldId))) return pref;
  const evId = currentEvent()?.packet;
  if (evId && st.packets[evId]?.layers.some((l) => l.fields.some((f) => f.id === fieldId))) return evId;
  for (const p of Object.values(st.packets)) {
    if (p.layers.some((l) => l.fields.some((f) => f.id === fieldId))) return p.id;
  }
  return undefined;
}

function findPacketWithLayer(proto: ProtoId): string | undefined {
  const st = simState();
  if (!st) return undefined;
  const pref = selectedPacket();
  if (pref && st.packets[pref]?.layers.some((l) => l.proto === proto)) return pref;
  const evId = currentEvent()?.packet;
  if (evId && st.packets[evId]?.layers.some((l) => l.proto === proto)) return evId;
  for (const p of Object.values(st.packets)) if (p.layers.some((l) => l.proto === proto)) return p.id;
  return undefined;
}

function findRowNode(table: TableKind, rowId: string): string | undefined {
  const st = simState();
  if (!st) return undefined;
  const ev = currentEvent();
  if (ev?.node && st.nodes[ev.node]?.tables[table]?.rows.some((r) => r.id === rowId)) return ev.node;
  for (const node of Object.values(st.nodes)) {
    if (node.tables[table]?.rows.some((r) => r.id === rowId)) return node.id;
  }
  return ev?.node;
}

function findMachineNode(machine: string): string | undefined {
  const st = simState();
  if (!st) return undefined;
  const pref = selectedNode();
  if (pref && st.nodes[pref]?.machines[machine]) return pref;
  for (const node of Object.values(st.nodes)) if (node.machines[machine]) return node.id;
  const parts = machine.split(':');
  if (parts.length > 1) {
    for (const node of Object.values(st.nodes)) {
      if (Object.keys(node.machines).some((k) => k === machine || k.startsWith(machine + ':'))) return node.id;
    }
  }
  return undefined;
}

export function applyFocusRef(ref: FocusRef): void {
  setDrawerCollapsed(false);
  const tl = timeline();
  const now = time();
  switch (ref.type) {
    case 'field': {
      let pid = findPacketWithField(ref.id);
      if (!pid) {
        const hit = findPacketTimeTarget(tl, now, (packet) => packet.layers.some((l) => l.fields.some((f) => f.id === ref.id)));
        if (hit) {
          setTime(hit.t, hit.eventId);
          pid = hit.packetId;
        }
      }
      if (pid) setSelectedPacket(pid);
      setHighlight({ type: 'field', id: ref.id, packetId: pid });
      setDrawerTab('inspector');
      break;
    }
    case 'row': {
      let nodeId = findRowNode(ref.table, ref.id);
      if (!nodeId) {
        const hit = findRowTimeTarget(tl, now, ref.table, ref.id);
        if (hit) {
          setTime(hit.t, hit.eventId);
          nodeId = hit.nodeId;
        }
      }
      if (nodeId) userSelectNode(nodeId);
      userSelectTable(ref.table);
      setHighlight({ type: 'row', table: ref.table, id: ref.id, nodeId });
      setDrawerTab('tables');
      break;
    }
    case 'state': {
      let nodeId = findMachineNode(ref.machine);
      if (!nodeId) {
        const hit = findStateTimeTarget(tl, now, ref.machine, ref.state);
        if (hit) {
          setTime(hit.t, hit.eventId);
          nodeId = hit.nodeId;
        }
      }
      setSelectedMachine(ref.machine);
      if (nodeId) setSelectedNode(nodeId);
      setHighlight({ type: 'state', machine: ref.machine, state: ref.state, nodeId });
      setDrawerTab('fsm');
      break;
    }
    case 'node': {
      userSelectNode(ref.id);
      setHighlight({ type: 'node', id: ref.id });
      break;
    }
    case 'link': {
      setHighlight({ type: 'link', id: ref.id });
      break;
    }
    case 'packet': {
      if (!simState()?.packets[ref.id]) {
        const hit = findPacketTimeTarget(tl, now, (packet) => packet.id === ref.id);
        if (hit) setTime(hit.t, hit.eventId);
      }
      setSelectedPacket(ref.id);
      setHighlight({ type: 'packet', id: ref.id });
      setDrawerTab('inspector');
      break;
    }
    case 'layer': {
      let pid = findPacketWithLayer(ref.proto);
      if (!pid) {
        const hit = findPacketTimeTarget(tl, now, (packet) => packet.layers.some((l) => l.proto === ref.proto));
        if (hit) {
          setTime(hit.t, hit.eventId);
          pid = hit.packetId;
        }
      }
      if (pid) setSelectedPacket(pid);
      setHighlight({ type: 'layer', proto: ref.proto, packetId: pid });
      setDrawerTab('inspector');
      break;
    }
  }
}

function parseStateRef(ref: string): { machine: string; state: string } {
  const i = ref.lastIndexOf(':');
  if (i < 0) return { machine: ref, state: '' };
  return { machine: ref.slice(0, i), state: ref.slice(i + 1) };
}

function isRefActive(kind: string, ref: string): boolean {
  const h = highlight();
  if (!h) return false;
  switch (kind) {
    case 'field': return h.type === 'field' && h.id === ref;
    case 'row': return h.type === 'row' && h.id === ref;
    case 'state': {
      const { machine, state } = parseStateRef(ref);
      return h.type === 'state' && h.machine === machine && h.state === state;
    }
    case 'node': return h.type === 'node' && h.id === ref;
    case 'link': return h.type === 'link' && h.id === ref;
    case 'packet': return h.type === 'packet' && h.id === ref;
    default: return false;
  }
}

function refLabel(kind: string, ref: string, l: 'zh' | 'en'): string {
  switch (kind) {
    case 'field': return fieldDisplayName(ref, l);
    case 'row': {
      const [table, ...rest] = ref.split(':');
      return rest.join(':') || ref;
    }
    case 'node': return ref;
    case 'link': return ref;
    case 'packet': return ref;
    case 'state': return ref;
    default: return ref;
  }
}

function renderMarkup(text: string, l: 'zh' | 'en') {
  const nodes: any[] = [];
  let last = 0;
  let idx = 0;
  let m: RegExpExecArray | null;
  MARKUP_RE.lastIndex = 0;
  while ((m = MARKUP_RE.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const kind = m[1];
    const ref = m[2].trim();
    const label = m[3]?.trim();
    const key = `${kind}-${ref}-${idx++}`;
    if (kind === 'param' || kind === 'mtu' || kind === 'fragmax') {
      let display: string;
      if (kind === 'param') display = formatParamValue(effectiveParamValue(ref), l);
      else if (kind === 'mtu') display = String(effectiveLinkMtu(ref));
      else {
        const mtu = effectiveLinkMtu(ref);
        display = String(Math.max(0, Math.floor((mtu - 20) / 8) * 8));
      }
      nodes.push(<span class="param-value">{display}</span>);
      last = MARKUP_RE.lastIndex;
      continue;
    }
    if (kind === 'term') {
      const term = glossaryMap.get(ref);
      const zhText = label || term?.zh || ref;
      const enText = label || term?.en || ref;
      if (l === 'zh' && term) {
        nodes.push(
          <Tooltip placement="bottom" gutter={6}>
            <Tooltip.Trigger class="term-ref">{zhText}</Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content class="tooltip-content">
                <div><strong>{term.en}</strong></div>
                <Show when={term.rfc}><div class="mono-cell">{term.rfc}</div></Show>
                <Show when={term.note}>{pick(term.note)}</Show>
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip>
        );
      } else {
        nodes.push(<span>{enText}</span>);
      }
      last = MARKUP_RE.lastIndex;
      continue;
    }
    const display = label || refLabel(kind, ref, l);
    const cls = () => `inline-ref ${kind}-ref ${isRefActive(kind, ref) ? 'active' : ''}`;
    const onClick = (e: MouseEvent) => {
      e.stopPropagation();
      if (kind === 'field') applyFocusRef({ type: 'field', id: ref });
      else if (kind === 'row') {
        const parts = ref.split(':');
        applyFocusRef({ type: 'row', table: parts[0] as TableKind, id: ref });
      }
      else if (kind === 'state') {
        const { machine, state } = parseStateRef(ref);
        applyFocusRef({ type: 'state', machine, state });
      }
      else if (kind === 'node') applyFocusRef({ type: 'node', id: ref });
      else if (kind === 'link') applyFocusRef({ type: 'link', id: ref });
      else if (kind === 'packet') applyFocusRef({ type: 'packet', id: ref });
    };
    nodes.push(<button class={cls()} onClick={onClick}>{display}</button>);
    last = MARKUP_RE.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function focusLabel(ref: FocusRef, l: 'zh' | 'en'): string {
  switch (ref.type) {
    case 'packet': return `packet:${ref.id}`;
    case 'field': return `field:${fieldDisplayName(ref.id, l)}`;
    case 'row': return `row:${ref.id}`;
    case 'state': return `state:${ref.machine}:${ref.state}`;
    case 'node': return `node:${ref.id}`;
    case 'link': return `link:${ref.id}`;
    case 'layer': return `layer:${ref.proto}`;
  }
}

export default function ExplainPanel() {
  const step = activeStep;
  const sc = scenario;

  createEffect(
    () => step()?.drawer,
    (d) => {
      if (d) {
        setDrawerTab(d);
        setDrawerCollapsed(false);
      }
    },
  );

  const bodyContent = createMemo(() => {
    const s = step();
    if (!s) return null;
    const text = pick(s.body) ?? '';
    return renderMarkup(text, lang());
  });

  const notesContent = createMemo(() => {
    const s = step();
    if (!s?.notes) return null;
    return pick(s.notes) ?? '';
  });

  return (
    <aside class="explain-col" aria-label={t('explain')}>
      <Show when={sc() && step()} fallback={<div class="stage-empty">{sc() ? t('noVisibleSteps') : t('selectScenario')}</div>}>
        <div class="explain-head">
          <div class="step-count">
            {t('step')} {stepIndex() + 1} / {visibleSteps().length} · {pick(sc()!.title)}
          </div>
          <h2 class="step-title">{pick(step()!.title)}</h2>
        </div>
        <div class="explain-body" onClick={() => { /* blank click keeps content */ }}>
          <p>{bodyContent()}</p>
        </div>
        <Show when={step()!.focus.length > 0}>
          <div class="focus-list" aria-label={t('focus')}>
            <span class="step-count" style={{ width: '100%' }}>{t('focus')} · {t('clickToHighlight')}</span>
            <For each={step()!.focus}>
              {(ref) => (
                <button
                  class="focus-chip"
                  onClick={() => applyFocusRef(ref)}
                >
                  {focusLabel(ref, lang())}
                </button>
              )}
            </For>
          </div>
        </Show>
        <Show when={notesContent()}>
          <details class="explain-notes">
            <summary>{t('notes')}</summary>
            <div style={{ 'margin-top': '4px' }}>{notesContent()}</div>
          </details>
        </Show>
        <div class="explain-nav">
          <button class="btn" data-nav-shortcut="true" disabled={stepIndex() <= 0} onClick={() => prevStep()}>← {t('prevStep')}</button>
          <button class="btn primary" data-nav-shortcut="true" disabled={stepIndex() >= visibleSteps().length - 1} onClick={() => nextStep()}>{t('nextStep')} →</button>
        </div>
      </Show>
      <Show when={!sc()}>
        <div class="stage-empty">{t('loading')}</div>
      </Show>
    </aside>
  );
}
