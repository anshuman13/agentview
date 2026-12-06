// Runs Biome lint plus the duplicate-type check and compares the findings per rule and file with lint-baseline.json:
// a count may never rise, and a count that fell must come down in the baseline too (`bun scripts/lint.ts --update`),
// so the freed slack does not let a new finding in later.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { compareBaseline } from './lintBaseline.js';

const root = path.join(import.meta.dir, '..');
const file = path.join(root, 'lint-baseline.json');
const run = Bun.spawnSync(['bunx', 'biome', 'lint', '--max-diagnostics=none', '--reporter=json', '.'], { cwd: root });
const report = JSON.parse(run.stdout.toString()) as {
  diagnostics: { category: string; message: string; location: { path: string; start?: { line: number } } }[];
};

// A type that crosses a process boundary lives in shared/: an exported type name declared in two of server, web and
// the hub counts as a finding under the type name.
const declared = new Map<string, Set<string>>();
for (const part of ['server/src', 'web/src', 'assistant/src']) {
  for (const f of new Bun.Glob('**/*.{ts,tsx}').scanSync(path.join(root, part))) {
    if (/\.test\.tsx?$/.test(f)) continue;
    const text = readFileSync(path.join(root, part, f), 'utf8');
    for (const m of text.matchAll(/^export (?:type|interface) (\w+)/gm)) {
      const where = declared.get(m[1]) ?? new Set<string>();
      declared.set(m[1], where.add(`${part}/${f}`));
    }
  }
}
for (const [name, files] of declared) {
  const parts = new Set([...files].map((f) => f.split('/')[0]));
  for (let i = 1; i < parts.size; i++)
    report.diagnostics.push({
      category: 'lint/custom/duplicateType',
      message: `declared in ${[...files].join(', ')}; move it to shared/`,
      location: { path: name },
    });
}

const counts: Record<string, number> = {};
for (const d of report.diagnostics) {
  const key = `${d.category.replace('lint/', '')} ${d.location.path}`;
  counts[key] = (counts[key] ?? 0) + 1;
}
const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));

if (process.argv.includes('--update')) {
  writeFileSync(file, `${JSON.stringify(sorted, null, 1)}\n`);
  console.log(`lint baseline: ${report.diagnostics.length} findings in ${Object.keys(sorted).length} entries`);
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(file, 'utf8')) as Record<string, number>;
const { worse, shrink } = compareBaseline(counts, baseline);
for (const [key, n] of worse) {
  const [rule, where] = key.split(' ');
  console.error(`${where}: ${rule} ${baseline[key] ?? 0} -> ${n}`);
  for (const d of report.diagnostics) {
    if (d.location.path === where && d.category.endsWith(rule))
      console.error(`  ${d.location.start ? `line ${d.location.start.line}: ` : ''}${d.message}`);
  }
}
if (worse.length) {
  console.error(`\n${worse.length} lint findings above the baseline. Fix them; do not raise the baseline.`);
  process.exit(1);
}
if (shrink.length) {
  for (const [key, n] of shrink) console.error(`${key.split(' ')[1]}: ${key.split(' ')[0]} ${baseline[key]} -> ${n}`);
  console.error(
    `\n${shrink.length} baseline entries can shrink. Run bun scripts/lint.ts --update and commit the baseline.`,
  );
  process.exit(1);
}
console.log(`lint ok: ${report.diagnostics.length} findings, none new`);
