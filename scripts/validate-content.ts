import { loadAllChapters } from '../src/content/catalog.ts';
import { validateProtocolDefinitions, validateScenarioList, validateGlossary, type ValidationIssue } from '../src/engine/validate.ts';
import { glossary } from '../src/i18n/glossary.ts';
import type { Scenario } from '../src/engine/types.ts';

export async function validateAll(opts: { runFaults?: boolean } = {}): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = [];
  issues.push(...validateProtocolDefinitions());
  issues.push(...validateGlossary(glossary));
  const chapters = await loadAllChapters();
  const scenarios: Scenario[] = [];
  for (const { id, chapter } of chapters) {
    if (chapter.meta.id !== id) issues.push({ level: 'error', where: `chapter:${id}`, message: `Chapter meta id mismatch: ${chapter.meta.id}` });
    if (!chapter.scenarios.length) issues.push({ level: 'error', where: `chapter:${id}`, message: 'Chapter has no scenarios' });
    for (const s of chapter.scenarios) {
      if (s.chapter !== id) issues.push({ level: 'error', where: `scenario:${s.id}`, message: `Scenario chapter mismatch: ${s.chapter}` });
      scenarios.push(s);
    }
  }
  issues.push(...validateScenarioList(scenarios, opts));
  return issues;
}

if (import.meta.main) {
  const issues = await validateAll({ runFaults: true });
  const errors = issues.filter((i) => i.level === 'error');
  for (const i of issues) console.log(`[${i.level}] ${i.where}: ${i.message}`);
  console.log(`\n${errors.length} errors, ${issues.length - errors.length} warnings`);
  if (errors.length > 0) process.exit(1);
}
