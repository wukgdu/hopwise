import type { ExplainStep, Scenario } from './types.ts';

export interface ParamOverrides {
  params?: Record<string, number | string | boolean>;
  faults?: Record<string, boolean>;
}

export function effectiveParamValue(
  scenario: Scenario | undefined,
  id: string,
  overrides: ParamOverrides = {},
): number | string | boolean | undefined {
  if (!scenario) return undefined;
  let value: number | string | boolean | undefined = overrides.params?.[id] ?? scenario.params.find((p) => p.id === id)?.default;
  for (const f of scenario.faults) {
    if (overrides.faults?.[f.id] && f.kind === 'param' && f.target === id) value = f.value ?? true;
  }
  return value;
}

export function isStepVisible(step: ExplainStep, scenario: Scenario, overrides: ParamOverrides = {}): boolean {
  const w = step.when;
  if (!w) return true;
  if (w.param !== undefined) {
    const value = effectiveParamValue(scenario, w.param, overrides);
    if (value === undefined) return false;
    if ('equals' in w && value !== w.equals) return false;
    if ('notEquals' in w && value === w.notEquals) return false;
    if (w.in && !w.in.includes(value)) return false;
  }
  if (w.fault !== undefined) {
    const active = !!overrides.faults?.[w.fault];
    if (active !== (w.active ?? true)) return false;
  }
  if (w.alsoFaults) {
    for (const [id, expected] of Object.entries(w.alsoFaults)) {
      if (!!overrides.faults?.[id] !== expected) return false;
    }
  }
  return true;
}
