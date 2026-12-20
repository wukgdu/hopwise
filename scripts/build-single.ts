#!/usr/bin/env bun
// Build a single self-contained HTML file (design §15.1).
// Fallback single-file inline scheme per §15.1 (Vite output inlined by the
// hopwise-single-inline plugin in vite.config.ts).
const proc = Bun.spawnSync(['bun', '--bun', 'x', 'vite', 'build'], {
  cwd: import.meta.dir + '/..',
  env: { ...process.env, SINGLE_FILE: '1' },
  stdout: 'inherit',
  stderr: 'inherit',
});
if (proc.exitCode !== 0) process.exit(proc.exitCode ?? 1);
console.log('\nSingle-file HTML written to dist-single/index.html');
