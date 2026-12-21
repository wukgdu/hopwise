import type { FocusRef, Localized, Row, Scenario, SimEvent, TableKind, Timeline } from './types.ts';
import { messageTypes, packetDefs, protocolDefs, RFC_PATTERN, stateMachines, fieldsBitSum, bgpPathAttributes } from './defs.ts';
import { runScenario } from './sim.ts';
import { eventsForStep, stateAt, type TimelineWithInitial } from './timeline.ts';
import { isStepVisible } from './stepCondition.ts';
import { glossaryMap } from '../i18n/glossary.ts';

/** Fixed seed set used for explicit lossMode='random' variants (and content seed-sweep tests). */
export const LOSS_SEED_SET = [0x5eed, 35, 1, 2, 7, 42, 123, 2024, 99991] as const;

export interface ValidationIssue {
  level: 'error' | 'warning';
  where: string;
  message: string;
}

export function isLocalizedNonEmpty(v: unknown): boolean {
  if (!v || typeof v !== 'object') return false;
  const loc = v as Localized<unknown>;
  if (typeof loc.zh === 'string' && typeof loc.en === 'string') {
    return loc.zh.trim().length > 0 && loc.en.trim().length > 0;
  }
  if (typeof loc.zh === 'object' && typeof loc.en === 'object') {
    return isLocalizedNonEmpty(loc.zh) && isLocalizedNonEmpty(loc.en);
  }
  return false;
}

function walkLocalized(v: unknown, where: string, issues: ValidationIssue[], seen = new Set<unknown>()): void {
  if (!v || typeof v !== 'object') return;
  if (seen.has(v)) return;
  seen.add(v);
  if (Array.isArray(v)) {
    v.forEach((x, i) => walkLocalized(x, `${where}[${i}]`, issues, seen));
    return;
  }
  const obj = v as Record<string, unknown>;
  if ('zh' in obj && 'en' in obj && (typeof obj.zh === 'string' || typeof obj.en === 'string')) {
    if (!isLocalizedNonEmpty(obj)) issues.push({ level: 'error', where, message: 'Localized zh/en must both be non-empty' });
    return;
  }
  for (const [k, val] of Object.entries(obj)) {
    if (k === 'rfc' || k === 'rfcRefs' || k === 'meta') continue;
    walkLocalized(val, `${where}.${k}`, issues, seen);
  }
}

function checkRfc(value: string | undefined, where: string, issues: ValidationIssue[]): void {
  if (!value || !value.trim()) {
    issues.push({ level: 'error', where, message: 'Missing rfc citation' });
    return;
  }
  if (!RFC_PATTERN.test(value.trim())) {
    issues.push({ level: 'error', where, message: `Invalid rfc citation format: ${value}` });
  }
}

export function validateProtocolDefinitions(): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const [key, def] of Object.entries(packetDefs)) {
    const sum = fieldsBitSum(def);
    if (sum !== def.headerBits) {
      issues.push({ level: 'error', where: `protocolDefs.${key}`, message: `Field bits sum ${sum} != headerBits ${def.headerBits}` });
    }
    const ids = new Set<string>();
    for (const fd of def.fields) {
      if (ids.has(fd.id)) issues.push({ level: 'error', where: `protocolDefs.${key}.${fd.id}`, message: 'Duplicate field id' });
      ids.add(fd.id);
      if (!isLocalizedNonEmpty(fd.name)) issues.push({ level: 'error', where: `protocolDefs.${key}.${fd.id}.name`, message: 'Localized name incomplete' });
      if (!isLocalizedNonEmpty(fd.desc)) issues.push({ level: 'error', where: `protocolDefs.${key}.${fd.id}.desc`, message: 'Localized desc incomplete' });
      checkRfc(fd.rfc, `protocolDefs.${key}.${fd.id}.rfc`, issues);
    }
    checkRfc(def.rfc, `protocolDefs.${key}.rfc`, issues);
    if (!isLocalizedNonEmpty(def.name)) issues.push({ level: 'error', where: `protocolDefs.${key}.name`, message: 'Localized protocol name incomplete' });
  }
  for (const [proto, def] of Object.entries(protocolDefs)) {
    const pdef = packetDefs[proto];
    if (!pdef) { issues.push({ level: 'error', where: `protocolDefs.${proto}`, message: 'No field table' }); continue; }
    if (pdef !== def) issues.push({ level: 'error', where: `protocolDefs.${proto}`, message: 'protocolDefs entry differs from packetDefs' });
  }
  for (const mt of messageTypes) {
    checkRfc(mt.rfc, `messageTypes.${mt.proto}.${mt.code}`, issues);
    if (!isLocalizedNonEmpty(mt.desc)) issues.push({ level: 'error', where: `messageTypes.${mt.proto}.${mt.code}.desc`, message: 'Localized desc incomplete' });
  }
  for (const attr of bgpPathAttributes) checkRfc(attr.rfc, `bgpPathAttributes.${attr.name}`, issues);
  // state machine reachability
  for (const [key, sm] of Object.entries(stateMachines)) {
    checkRfc(sm.rfc, `stateMachines.${key}.rfc`, issues);
    if (!isLocalizedNonEmpty(sm.name)) issues.push({ level: 'error', where: `stateMachines.${key}.name`, message: 'Localized name incomplete' });
    const stateNames = new Set(sm.states.map((s) => s.name));
    if (!stateNames.has(sm.initial)) issues.push({ level: 'error', where: `stateMachines.${key}`, message: `Initial state ${sm.initial} not in states` });
    for (const st of sm.states) {
      if (!isLocalizedNonEmpty(st.desc)) issues.push({ level: 'error', where: `stateMachines.${key}.${st.name}.desc`, message: 'Localized desc incomplete' });
      checkRfc(st.rfc, `stateMachines.${key}.${st.name}.rfc`, issues);
    }
    const reachable = new Set<string>([sm.initial]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const t of sm.transitions) {
        if (!stateNames.has(t.from) || !stateNames.has(t.to)) {
          issues.push({ level: 'error', where: `stateMachines.${key}`, message: `Transition references unknown state: ${t.from} -> ${t.to}` });
        }
        if (!isLocalizedNonEmpty(t.condition) || !isLocalizedNonEmpty(t.actions)) {
          issues.push({ level: 'error', where: `stateMachines.${key}`, message: `Transition ${t.from}->${t.to} localized text incomplete` });
        }
        checkRfc(t.rfc, `stateMachines.${key}.transition.${t.from}->${t.to}`, issues);
        if (reachable.has(t.from) && !reachable.has(t.to)) { reachable.add(t.to); changed = true; }
      }
    }
    for (const st of sm.states) {
      if (!reachable.has(st.name)) issues.push({ level: 'error', where: `stateMachines.${key}`, message: `State ${st.name} unreachable from ${sm.initial}` });
    }
    // dead-state check: must have at least one outgoing transition unless it's a terminal (we allow CLOSED as terminal-with-reexit)
    for (const st of sm.states) {
      const hasOut = sm.transitions.some((t) => t.from === st.name);
      if (!hasOut) issues.push({ level: 'error', where: `stateMachines.${key}`, message: `Dead state (no outgoing transition): ${st.name}` });
    }
  }
  return issues;
}

function collectTimelineFacts(tl: Timeline) {
  const rowKeys = new Set<string>();
  const packets = new Set<string>();
  const fields = new Set<string>();
  const layers = new Set<string>();
  const machines = new Map<string, Set<string>>();
  const addPacket = (p: any) => {
    if (!p) return;
    packets.add(p.id);
    for (const l of p.layers ?? []) {
      layers.add(l.proto);
      for (const f of l.fields ?? []) fields.add(f.id);
    }
  };
  for (const ev of tl.events) {
    if (ev.table?.kind && ev.table.rowId) rowKeys.add(`${ev.table.kind}|${ev.table.rowId}`);
    const d: any = ev.data ?? {};
    if (d.row?.id && (ev.table?.kind || d.tableKind)) rowKeys.add(`${ev.table?.kind ?? d.tableKind}|${d.row.id}`);
    if (d.packet) addPacket(d.packet);
    if (ev.packet && d.packet?.id) addPacket(d.packet);
    if (ev.kind === 'proto.state') {
      const m = d.machine ?? 'unknown';
      let set = machines.get(m);
      if (!set) { set = new Set(); machines.set(m, set); }
      if (d.from) set.add(d.from);
      if (d.to) set.add(d.to);
      for (const s of d.states ?? []) set.add(s);
      if (ev.node) {
        const key = `${ev.node}|${m}`;
        let set2 = machines.get(key);
        if (!set2) { set2 = new Set(); machines.set(key, set2); }
        if (d.from) set2.add(d.from);
        if (d.to) set2.add(d.to);
      }
    }
    if (ev.kind === 'app.recv' && d.action === 'vxlan.decapsulate' && ev.packet) packets.add(ev.packet);
  }
  const st = stateAt(tl, tl.duration);
  for (const node of Object.values(st.nodes)) {
    for (const [kind, table] of Object.entries(node.tables)) {
      for (const row of table?.rows ?? []) rowKeys.add(`${kind}|${row.id}`);
    }
    for (const [key, sm] of Object.entries(node.machines)) {
      let set = machines.get(key);
      if (!set) { set = new Set(); machines.set(key, set); }
      set.add(sm.current);
      for (const h of sm.history) { set.add(h.from); set.add(h.to); }
    }
  }
  for (const p of Object.values(st.packets)) {
    for (const l of p.layers) {
      layers.add(l.proto);
      for (const f of l.fields) fields.add(f.id);
    }
  }
  return { rowKeys, packets, fields, layers, machines };
}

const MARKUP_RE = /\[\[(term|field|row|state|node|link|packet|param|mtu|fragmax):([^\]|]+)(?:\|[^\]]*)?\]\]/g;

export function validateScenario(scenario: Scenario, opts: { runFaults?: boolean } = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const where = `scenario:${scenario.id}`;
  if (!scenario.id) issues.push({ level: 'error', where, message: 'Missing id' });
  if (!isLocalizedNonEmpty(scenario.title)) issues.push({ level: 'error', where, message: 'Title localized incomplete' });
  if (!isLocalizedNonEmpty(scenario.summary)) issues.push({ level: 'error', where, message: 'Summary localized incomplete' });
  walkLocalized(scenario.title, `${where}.title`, issues);
  walkLocalized(scenario.summary, `${where}.summary`, issues);
  if (!scenario.rfcRefs || scenario.rfcRefs.length === 0) issues.push({ level: 'error', where, message: 'rfcRefs empty' });
  for (const r of scenario.rfcRefs) checkRfc(r, `${where}.rfcRefs`, issues);
  const nodeIds = new Set(scenario.topology.nodes.map((n) => n.id));
  const linkIds = new Set(scenario.topology.links.map((l) => l.id));
  for (const n of scenario.topology.nodes) {
    if (!n.label) issues.push({ level: 'error', where: `${where}.node.${n.id}`, message: 'Missing label' });
    for (const i of n.ifaces) if (!i.name) issues.push({ level: 'error', where: `${where}.node.${n.id}.${i.id}`, message: 'Missing iface name' });
  }
  for (const l of scenario.topology.links) {
    if (!nodeIds.has(l.a.node) || !nodeIds.has(l.b.node)) issues.push({ level: 'error', where: `${where}.link.${l.id}`, message: 'Link endpoint node missing' });
  }
  for (const p of scenario.params) {
    if (!isLocalizedNonEmpty(p.label)) issues.push({ level: 'error', where: `${where}.param.${p.id}`, message: 'Param label incomplete' });
    if (!isLocalizedNonEmpty(p.affects)) issues.push({ level: 'error', where: `${where}.param.${p.id}`, message: 'Param affects incomplete' });
    if (p.kind === 'number') {
      const v = Number(p.default);
      if (!Number.isFinite(v)) issues.push({ level: 'error', where: `${where}.param.${p.id}`, message: 'Number default not finite' });
      if (p.min !== undefined && v < p.min) issues.push({ level: 'error', where: `${where}.param.${p.id}`, message: 'Default below min' });
      if (p.max !== undefined && v > p.max) issues.push({ level: 'error', where: `${where}.param.${p.id}`, message: 'Default above max' });
    }
    if (p.kind === 'select' && p.options && !p.options.some((o) => o.value === String(p.default))) {
      issues.push({ level: 'error', where: `${where}.param.${p.id}`, message: 'Select default not in options' });
    }
  }
  for (const f of scenario.faults) {
    if (!isLocalizedNonEmpty(f.label)) issues.push({ level: 'error', where: `${where}.fault.${f.id}`, message: 'Fault label incomplete' });
    if (!isLocalizedNonEmpty(f.description)) issues.push({ level: 'error', where: `${where}.fault.${f.id}`, message: 'Fault description incomplete' });
  }
  let tl: Timeline;
  try {
    tl = runScenario(scenario);
  } catch (e: any) {
    issues.push({ level: 'error', where, message: `Simulation threw: ${e?.message ?? e}` });
    return issues;
  }
  if (tl.events.length === 0) issues.push({ level: 'error', where, message: 'Timeline has no events' });
  for (let i = 1; i < tl.events.length; i++) {
    if (tl.events[i].t < tl.events[i - 1].t) {
      issues.push({ level: 'error', where, message: `Events not sorted at index ${i} (${tl.events[i - 1].t} > ${tl.events[i].t})` });
      break;
    }
  }
  const facts = collectTimelineFacts(tl);
  // Step checks
  const eventOrder = new Map(tl.events.map((e, i) => [e.id, i]));
  let prevStepIndex = -1;
  let prevStepId = '';
  const stepIds = new Set<string>();
  for (const step of scenario.steps) {
    if (stepIds.has(step.id)) issues.push({ level: 'error', where: `${where}.step.${step.id}`, message: 'Duplicate step id' });
    stepIds.add(step.id);
    walkLocalized(step.title, `${where}.step.${step.id}.title`, issues);
    walkLocalized(step.body, `${where}.step.${step.id}.body`, issues);
    if (step.notes) walkLocalized(step.notes, `${where}.step.${step.id}.notes`, issues);
    if (step.when) {
      const cond = step.when;
      if (cond.param === undefined && cond.fault === undefined) {
        issues.push({ level: 'error', where: `${where}.step.${step.id}.when`, message: 'Step condition must reference a param or fault' });
      }
      if (cond.param !== undefined) {
        const condParam = scenario.params.find((p) => p.id === cond.param);
        if (!condParam) {
          issues.push({ level: 'error', where: `${where}.step.${step.id}.when`, message: `Step condition references unknown param: ${cond.param}` });
        } else if (cond.equals === undefined && cond.notEquals === undefined && !cond.in) {
          issues.push({ level: 'error', where: `${where}.step.${step.id}.when`, message: 'Param condition has no comparison (equals/notEquals/in)' });
        } else if (condParam.kind === 'select') {
          const allowed = new Set((condParam.options ?? []).map((o) => o.value));
          const vals = [
            ...(cond.equals !== undefined ? [String(cond.equals)] : []),
            ...(cond.notEquals !== undefined ? [String(cond.notEquals)] : []),
            ...(cond.in ?? []).map(String),
          ];
          const bad = vals.find((v) => !allowed.has(v));
          if (bad !== undefined) issues.push({ level: 'error', where: `${where}.step.${step.id}.when`, message: `Param condition value is not a select option: ${bad}` });
        }
      }
      if (cond.fault !== undefined) {
        if (!scenario.faults.some((f) => f.id === cond.fault)) {
          issues.push({ level: 'error', where: `${where}.step.${step.id}.when`, message: `Step condition references unknown fault: ${cond.fault}` });
        }
        if (cond.active !== undefined && typeof cond.active !== 'boolean') {
          issues.push({ level: 'error', where: `${where}.step.${step.id}.when`, message: 'Fault condition active must be boolean' });
        }
      }
      if (cond.alsoFaults) {
        for (const [id, expected] of Object.entries(cond.alsoFaults)) {
          if (!scenario.faults.some((f) => f.id === id)) {
            issues.push({ level: 'error', where: `${where}.step.${step.id}.when`, message: `Step condition references unknown fault: ${id}` });
          }
          if (typeof expected !== 'boolean') {
            issues.push({ level: 'error', where: `${where}.step.${step.id}.when`, message: 'Fault condition active must be boolean' });
          }
        }
      }
    }
    if (!isStepVisible(step, scenario)) continue;
    if (!step.bind || (!step.bind.eventId && !step.bind.eventKind && step.bind.at === undefined)) {
      issues.push({ level: 'error', where: `${where}.step.${step.id}`, message: 'Step missing bind' });
    } else {
      const ev = eventsForStep(tl, step.bind, { strict: true });
      if (!ev) {
        issues.push({ level: 'error', where: `${where}.step.${step.id}`, message: `bind does not resolve to any event: ${JSON.stringify(step.bind)}` });
      } else {
        const idx = eventOrder.get(ev.id) ?? -1;
        if (idx <= prevStepIndex) {
          issues.push({
            level: 'error',
            where: `${where}.step.${step.id}`,
            message: `Step does not advance the timeline past ${prevStepId || 'start'} (event index ${idx} <= ${prevStepIndex})`,
          });
        }
        prevStepIndex = idx;
        prevStepId = step.id;
      }
    }
    for (const focus of step.focus) validateFocusRef(focus, scenario, facts, `${where}.step.${step.id}.focus`, issues);
    // markup refs
    for (const lang of ['zh', 'en'] as const) {
      const text = step.body[lang] ?? '';
      const w = `${where}.step.${step.id}.body.${lang}`;
      for (const m of text.matchAll(MARKUP_RE)) {
        const kind = m[1];
        const ref = m[2].trim();
        if (kind === 'term') {
          if (!glossaryMap.has(ref)) issues.push({ level: 'error', where: w, message: `Unknown term: ${ref}` });
        } else if (kind === 'param') {
          if (!scenario.params.some((p) => p.id === ref)) issues.push({ level: 'error', where: w, message: `Unknown param token: ${ref}` });
        } else if (kind === 'mtu' || kind === 'fragmax') {
          if (!linkIds.has(ref)) issues.push({ level: 'error', where: w, message: `Unknown link MTU token: ${ref}` });
        } else if (kind === 'field') {
          if (!facts.fields.has(ref)) issues.push({ level: 'error', where: w, message: `Unknown field: ${ref}` });
        } else if (kind === 'row') {
          if (![...facts.rowKeys].some((k) => k.endsWith(`|${ref}`))) issues.push({ level: 'error', where: w, message: `Unresolved row reference: ${ref}` });
        } else if (kind === 'state') {
          const ci = ref.lastIndexOf(':');
          if (ci <= 0) {
            issues.push({ level: 'error', where: w, message: `Unresolved state reference: ${ref}` });
          } else {
            const machine = ref.slice(0, ci);
            const state = ref.slice(ci + 1);
            const def = stateMachines[machine];
            if (def) {
              if (!def.states.some((s) => s.name === state)) issues.push({ level: 'error', where: w, message: `Unresolved state reference: ${ref}` });
            } else if (!hasMachineState(facts, machine, state)) {
              issues.push({ level: 'error', where: w, message: `Unresolved state reference: ${ref}` });
            }
          }
        } else if (kind === 'node') {
          if (!nodeIds.has(ref)) issues.push({ level: 'error', where: w, message: `Unknown node: ${ref}` });
        } else if (kind === 'link') {
          if (!linkIds.has(ref)) issues.push({ level: 'error', where: w, message: `Unknown link: ${ref}` });
        } else if (kind === 'packet') {
          if (!facts.packets.has(ref)) issues.push({ level: 'error', where: w, message: `Unknown packet: ${ref}` });
        }
      }
      // unclosed markup / forbidden markup
      const stripped = text.replace(MARKUP_RE, '');
      if (stripped.includes('[[') || stripped.includes(']]')) issues.push({ level: 'error', where: w, message: 'Malformed markup syntax' });
    }
  }
  // placeholder scan
  const raw = JSON.stringify(scenario);
  const placeholder = /\bTODO\b|待补充|\bxxx\b/i.exec(raw);
  if (placeholder) issues.push({ level: 'error', where, message: `Placeholder found: ${placeholder[0]}` });
  // parameter / fault / combination variants: every extreme, option, fault and key
  // multi-variable combination must keep visible step binds resolvable and strictly ordered.
  if (opts.runFaults) {
    const runVariant = (variantWhere: string, simOpts: Parameters<typeof runScenario>[1]) => {
      try {
        const tl2 = runScenario(scenario, simOpts);
        if (tl2.events.length === 0) {
          issues.push({ level: 'error', where: variantWhere, message: 'Empty timeline after variant run' });
          return;
        }
        const variantCtx = { params: simOpts?.params ?? {}, faults: simOpts?.faultOverrides ?? {} };
        const variantOrder = new Map(tl2.events.map((e, i) => [e.id, i]));
        let prevVisibleIdx = -1;
        let prevVisibleId = '';
        const visibleSteps: typeof scenario.steps = [];
        for (const step of scenario.steps) {
          if (!isStepVisible(step, scenario, variantCtx)) continue;
          visibleSteps.push(step);
          const ev = eventsForStep(tl2, step.bind, { strict: true });
          if (!ev) {
            issues.push({ level: 'error', where: `${variantWhere}.step.${step.id}`, message: `bind does not resolve under variant: ${JSON.stringify(step.bind)}` });
            continue;
          }
          const idx = variantOrder.get(ev.id) ?? -1;
          if (idx <= prevVisibleIdx) {
            issues.push({
              level: 'error',
              where: `${variantWhere}.step.${step.id}`,
              message: `Step does not advance the timeline under variant past ${prevVisibleId || 'start'} (event index ${idx} <= ${prevVisibleIdx})`,
            });
          }
          prevVisibleIdx = idx;
          prevVisibleId = step.id;
        }
        if (visibleSteps.length === 0) {
          issues.push({ level: 'error', where: variantWhere, message: 'No visible explanation steps under variant' });
        }
        // Active loss faults must have a visible, fault-specific explanation step.
        for (const f of scenario.faults) {
          if (f.kind !== 'loss' || !variantCtx.faults[f.id]) continue;
          const covered = visibleSteps.some((step) => step.when?.fault === f.id && step.when.active !== false);
          if (!covered) {
            issues.push({
              level: 'error',
              where: `${variantWhere}.fault.${f.id}`,
              message: `Active loss fault has no visible explanation step (expect a step with when.fault='${f.id}' and active: true)`,
            });
          }
        }
      } catch (e: any) {
        issues.push({ level: 'error', where: variantWhere, message: `Simulation threw: ${e?.message ?? e}` });
      }
    };
    const usesRandomLoss = (simOpts: Parameters<typeof runScenario>[1]): boolean => {
      const activeFaults = simOpts?.faultOverrides ?? {};
      return scenario.topology.links.some((link) => {
        let loss = link.loss ?? 0;
        let mode = link.lossMode ?? 'first';
        for (const f of scenario.faults) {
          if (f.kind !== 'loss' || !activeFaults[f.id] || f.target !== link.id) continue;
          loss = Number(f.value ?? 0.2);
          if (f.lossMode !== undefined) mode = f.lossMode;
        }
        return loss > 0 && mode === 'random';
      });
    };
    const checkVariant = (variantWhere: string, simOpts: Parameters<typeof runScenario>[1]) => {
      if (usesRandomLoss(simOpts)) {
        for (const seed of LOSS_SEED_SET) {
          runVariant(seed === 0x5eed ? variantWhere : `${variantWhere}@seed=${seed}`, { ...simOpts, seed });
        }
      } else {
        runVariant(variantWhere, simOpts);
      }
    };

    const paramVariants: Array<{ label: string; params: Record<string, number | string | boolean> }> = [];
    for (const p of scenario.params) {
      if (p.kind === 'number') {
        if (p.min !== undefined) paramVariants.push({ label: `param.${p.id}=min`, params: { [p.id]: p.min } });
        if (p.max !== undefined) paramVariants.push({ label: `param.${p.id}=max`, params: { [p.id]: p.max } });
      } else if (p.kind === 'select') {
        for (const o of p.options ?? []) paramVariants.push({ label: `param.${p.id}=${o.value}`, params: { [p.id]: o.value } });
      } else if (p.kind === 'boolean') {
        paramVariants.push({ label: `param.${p.id}=true`, params: { [p.id]: true } });
        paramVariants.push({ label: `param.${p.id}=false`, params: { [p.id]: false } });
      } else {
        paramVariants.push({ label: `param.${p.id}`, params: { [p.id]: p.default } });
      }
    }
    for (const pv of paramVariants) checkVariant(`${where}.${pv.label}`, { params: pv.params });
    for (const f of scenario.faults) {
      checkVariant(`${where}.fault.${f.id}`, { faultOverrides: { [f.id]: true } });
    }

    if (scenario.faults.length > 0) {
      const allFaults = Object.fromEntries(scenario.faults.map((f) => [f.id, true]));
      // All faults active alone, each parameter extreme x all faults, and all
      // parameters together at their lower/upper extremes x all faults.
      checkVariant(`${where}.combo.allFaults`, { faultOverrides: allFaults });
      for (const pv of paramVariants) {
        checkVariant(`${where}.combo.${pv.label}+allFaults`, { params: pv.params, faultOverrides: allFaults });
      }
      if (scenario.params.length > 0) {
        const allExtremeParams = (mode: 'min' | 'max') => {
          const params: Record<string, number | string | boolean> = {};
          for (const p of scenario.params) {
            if (p.kind === 'number') params[p.id] = mode === 'min' ? (p.min ?? p.default) : (p.max ?? p.default);
            else if (p.kind === 'select') {
              const opts = p.options ?? [];
              params[p.id] = mode === 'min' ? (opts[0]?.value ?? p.default) : (opts[opts.length - 1]?.value ?? p.default);
            } else if (p.kind === 'boolean') params[p.id] = mode === 'max';
            else params[p.id] = p.default;
          }
          return params;
        };
        checkVariant(`${where}.combo.allParamsMin+allFaults`, { params: allExtremeParams('min'), faultOverrides: allFaults });
        checkVariant(`${where}.combo.allParamsMax+allFaults`, { params: allExtremeParams('max'), faultOverrides: allFaults });
      }
    }
  }
  return issues;
}

function hasMachineState(facts: ReturnType<typeof collectTimelineFacts>, machine: string, state: string): boolean {
  const set = facts.machines.get(machine);
  return !!set && set.has(state);
}

function validateFocusRef(ref: FocusRef, scenario: Scenario, facts: ReturnType<typeof collectTimelineFacts>, where: string, issues: ValidationIssue[]): void {
  if (ref.type === 'node') {
    if (!scenario.topology.nodes.some((n) => n.id === ref.id)) issues.push({ level: 'error', where, message: `Focus node missing: ${ref.id}` });
  } else if (ref.type === 'link') {
    if (!scenario.topology.links.some((l) => l.id === ref.id)) issues.push({ level: 'error', where, message: `Focus link missing: ${ref.id}` });
  } else if (ref.type === 'field') {
    if (!facts.fields.has(ref.id)) issues.push({ level: 'error', where, message: `Focus field not in scenario packets: ${ref.id}` });
  } else if (ref.type === 'layer') {
    if (!facts.layers.has(ref.proto)) issues.push({ level: 'error', where, message: `Focus layer not in scenario packets: ${ref.proto}` });
  } else if (ref.type === 'packet') {
    if (!facts.packets.has(ref.id)) issues.push({ level: 'error', where, message: `Focus packet missing: ${ref.id}` });
  } else if (ref.type === 'row') {
    const key = `${ref.table}|${ref.id}`;
    if (!facts.rowKeys.has(key)) issues.push({ level: 'error', where, message: `Focus row missing: ${ref.table} ${ref.id}` });
  } else if (ref.type === 'state') {
    if (!hasMachineState(facts, ref.machine, ref.state) && !stateMachines[ref.machine]) {
      issues.push({ level: 'error', where, message: `Focus state missing: ${ref.machine} ${ref.state}` });
    } else if (stateMachines[ref.machine] && !stateMachines[ref.machine].states.some((s) => s.name === ref.state)) {
      issues.push({ level: 'error', where, message: `Focus state unknown: ${ref.machine} ${ref.state}` });
    }
  }
}

export function validateScenarioList(scenarios: Scenario[], opts: { runFaults?: boolean } = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const ids = new Set<string>();
  for (const s of scenarios) {
    if (ids.has(s.id)) issues.push({ level: 'error', where: `scenario:${s.id}`, message: 'Duplicate scenario id' });
    ids.add(s.id);
    issues.push(...validateScenario(s, opts));
  }
  return issues;
}

export function validateGlossary(terms: Array<{ id: string; zh: string; en: string; rfc?: string }>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const ids = new Set<string>();
  for (const t of terms) {
    if (ids.has(t.id)) issues.push({ level: 'error', where: `glossary.${t.id}`, message: 'Duplicate term id' });
    ids.add(t.id);
    if (!t.zh || !t.en) issues.push({ level: 'error', where: `glossary.${t.id}`, message: 'Missing zh/en' });
    if (t.rfc) checkRfc(t.rfc, `glossary.${t.id}.rfc`, issues);
  }
  return issues;
}

export function allScenarioRefs(scenarios: Scenario[], tls: Map<string, Timeline>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const sc of scenarios) {
    const tl = tls.get(sc.id) ?? tls.get(`${sc.chapter}/${sc.id}`) ?? tls.get(`${sc.chapter}:${sc.id}`);
    if (!tl) {
      issues.push({ level: 'error', where: `scenario:${sc.id}`, message: 'Missing timeline for scenario reference validation' });
      continue;
    }
    const facts = collectTimelineFacts(tl);
    for (const step of sc.steps) {
      for (const focus of step.focus) validateFocusRef(focus, sc, facts, `scenario:${sc.id}.step.${step.id}.focus`, issues);
      for (const lang of ['zh', 'en'] as const) {
        const text = step.body[lang] ?? '';
        const w = `scenario:${sc.id}.step.${step.id}.body.${lang}`;
        for (const m of text.matchAll(MARKUP_RE)) {
          const kind = m[1];
          const ref = m[2].trim();
          if (kind === 'term' && !glossaryMap.has(ref)) issues.push({ level: 'error', where: w, message: `Unknown term: ${ref}` });
          if (kind === 'field' && !facts.fields.has(ref)) issues.push({ level: 'error', where: w, message: `Unknown field: ${ref}` });
          if (kind === 'row' && ![...facts.rowKeys].some((k) => k.endsWith(`|${ref}`))) issues.push({ level: 'error', where: w, message: `Unresolved row reference: ${ref}` });
          if (kind === 'packet' && !facts.packets.has(ref)) issues.push({ level: 'error', where: w, message: `Unknown packet: ${ref}` });
          if (kind === 'node' && !sc.topology.nodes.some((n) => n.id === ref)) issues.push({ level: 'error', where: w, message: `Unknown node: ${ref}` });
          if (kind === 'link' && !sc.topology.links.some((l) => l.id === ref)) issues.push({ level: 'error', where: w, message: `Unknown link: ${ref}` });
          if (kind === 'param' && !sc.params.some((p) => p.id === ref)) issues.push({ level: 'error', where: w, message: `Unknown param token: ${ref}` });
          if ((kind === 'mtu' || kind === 'fragmax') && !sc.topology.links.some((l) => l.id === ref)) issues.push({ level: 'error', where: w, message: `Unknown link MTU token: ${ref}` });
        }
      }
    }
  }
  return issues;
}
