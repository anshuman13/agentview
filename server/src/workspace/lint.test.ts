import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { lintFile, parseBiomeReport, parseEslintReport, parseRuffReport } from './lint.js';

// Recorded from `biome lint --reporter=json` 2.6 on `let a = 1;\nif (a == 2) {}`.
const reply = [
  'The `json` and `json-pretty` reporters are experimental and may change in patch releases.',
  '{"summary":{"errors":1,"warnings":1},"diagnostics":[{"severity":"warning","message":"This let declares a variable that is only assigned once.","category":"lint/style/useConst","location":{"path":"/t/x.ts","start":{"line":1,"column":1},"end":{"line":1,"column":4}},"advices":[{"start":{"line":1,"column":5},"end":{"line":1,"column":6},"text":"Safe fix: Use const instead."}]},{"severity":"error","message":"Using == may be unsafe if you are relying on type coercion.","category":"lint/suspicious/noDoubleEquals","location":{"path":"/t/x.ts","start":{"line":2,"column":7},"end":{"line":2,"column":9}},"advices":[]}],"command":"lint"}',
  'lint ━━━━━━━━',
  '  × Some errors were emitted while running checks.',
].join('\n');

it('parses Biome lint diagnostics with rule, severity and safe fix', () => {
  expect(parseBiomeReport(reply)).toEqual([
    {
      line: 1,
      col: 1,
      endLine: 1,
      endCol: 4,
      message: 'This let declares a variable that is only assigned once.',
      severity: 'warning',
      rule: 'lint/style/useConst',
      fixable: true,
      url: 'https://biomejs.dev/linter/rules/use-const',
    },
    {
      line: 2,
      col: 7,
      endLine: 2,
      endCol: 9,
      message: 'Using == may be unsafe if you are relying on type coercion.',
      severity: 'error',
      rule: 'lint/suspicious/noDoubleEquals',
      fixable: false,
      url: 'https://biomejs.dev/linter/rules/no-double-equals',
    },
  ]);
  expect(parseBiomeReport('no report')).toEqual([]);
});

// Recorded from `ruff check --output-format=json` 0.17 (fix edits trimmed), then a syntax error.
const ruff =
  '[{"cell":null,"code":"F401","end_location":{"column":10,"row":1},"filename":"/t/x.py","fix":{"applicability":"safe","edits":[],"message":"Remove unused import: `os`"},"location":{"column":8,"row":1},"message":"`os` imported but unused","name":"unused-import","noqa_row":1,"severity":"error","url":"https://docs.astral.sh/ruff/rules/unused-import"},' +
  '{"cell":null,"code":"invalid-syntax","end_location":{"column":1,"row":3},"filename":"/t/x.py","fix":null,"location":{"column":1,"row":3},"message":"unexpected EOF while parsing","name":"invalid-syntax","noqa_row":null,"severity":"error","url":null}]';

it('parses ruff diagnostics, syntax errors as errors and rules as warnings', () => {
  expect(parseRuffReport(ruff)).toEqual([
    {
      line: 1,
      col: 8,
      endLine: 1,
      endCol: 10,
      message: '`os` imported but unused',
      severity: 'warning',
      rule: 'F401',
      fixable: true,
      tool: 'ruff',
      url: 'https://docs.astral.sh/ruff/rules/unused-import',
    },
    {
      line: 3,
      col: 1,
      endLine: 3,
      endCol: 1,
      message: 'unexpected EOF while parsing',
      severity: 'error',
      rule: 'invalid-syntax',
      fixable: false,
      tool: 'ruff',
    },
  ]);
  expect(parseRuffReport('')).toEqual([]);
});

// Recorded from `eslint --stdin --format json` 9.39 on `let a = 1;\nif (a == 2) {}` (prefer-const, eqeqeq), then a
// parse error and the notice for a file no config matches.
const eslint = JSON.stringify([
  {
    filePath: '/t/x.js',
    messages: [
      {
        ruleId: 'prefer-const',
        severity: 1,
        message: "'a' is never reassigned. Use 'const' instead.",
        line: 1,
        column: 5,
        endLine: 1,
        endColumn: 6,
        fix: { range: [0, 10], text: 'const a = 1;' },
      },
      {
        ruleId: 'eqeqeq',
        severity: 2,
        message: "Expected '===' and instead saw '=='.",
        line: 2,
        column: 7,
        endLine: 2,
        endColumn: 9,
      },
      { ruleId: null, fatal: true, severity: 2, message: 'Parsing error: Unexpected token ;', line: 3, column: 10 },
      { ruleId: null, severity: 1, message: 'File ignored because no matching configuration was supplied.' },
    ],
  },
]);

it('parses ESLint messages with rule, severity and fix, and drops rule-less notices', () => {
  expect(parseEslintReport(eslint)).toEqual([
    {
      line: 1,
      col: 5,
      endLine: 1,
      endCol: 6,
      message: "'a' is never reassigned. Use 'const' instead.",
      severity: 'warning',
      rule: 'prefer-const',
      fixable: true,
      tool: 'eslint',
    },
    {
      line: 2,
      col: 7,
      endLine: 2,
      endCol: 9,
      message: "Expected '===' and instead saw '=='.",
      severity: 'error',
      rule: 'eqeqeq',
      fixable: false,
      tool: 'eslint',
    },
    {
      line: 3,
      col: 10,
      endLine: 3,
      endCol: 10,
      message: 'Parsing error: Unexpected token ;',
      severity: 'error',
      rule: 'parse-error',
      fixable: false,
      tool: 'eslint',
    },
  ]);
  expect(parseEslintReport('')).toEqual([]);
});

describe('lintFile picks the linter from the project', () => {
  const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-lint-')));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  const put = (rel: string, text = '') => {
    const p = path.join(tmp, rel);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, text);
    return p;
  };
  // A stand-in binary: prints fix when called with the fix flag, else report.
  const tool = (rel: string, flag: string, report: string, fix: string) =>
    chmodSync(
      put(
        rel,
        `#!/bin/sh\ncat >/dev/null\ncase "$*" in *${flag}*) printf '%s' '${fix}';; *) printf '%s' '${report}';; esac\n`,
      ),
      0o755,
    );
  const fixedJs = 'const a = 1;\n';
  tool(
    'repo/node_modules/.bin/eslint',
    '--fix-dry-run',
    eslint.replaceAll("'", "'\\''"),
    JSON.stringify([{ output: fixedJs }]),
  );
  put('repo/web/eslint.config.js', 'export default [];');
  put('repo/legacy/.eslintrc.json', '{}');
  put('repo/pkg/package.json', '{"eslintConfig":{}}');
  put('repo/plain/package.json', '{"name":"plain"}');
  tool('repo/both/node_modules/.bin/biome', '--write', '{"diagnostics":[]}', '');
  put('repo/both/biome.json', '{}');
  put('repo/both/eslint.config.js', 'export default [];');
  tool(
    'repo/py/.venv/bin/ruff',
    '--fix',
    '[{"code":"F401","message":"unused","location":{"row":1,"column":8},"fix":{"applicability":"safe"}}]',
    'x = 1\n',
  );
  const root = path.join(tmp, 'repo');

  it('runs ESLint from eslint.config.*, .eslintrc* or package.json eslintConfig, with its fixed text', async () => {
    for (const dir of ['web', 'legacy', 'pkg']) {
      const r = await lintFile(root, `${dir}/a.js`, 'let a = 1;\n');
      expect(r).toMatchObject({ fixed: fixedJs });
      expect('diagnostics' in r && r.diagnostics.map((d) => `${d.tool} ${d.rule}`)).toEqual([
        'eslint prefer-const',
        'eslint eqeqeq',
        'eslint parse-error',
      ]);
    }
  });

  it('prefers Biome, and lints nothing without a config', async () => {
    expect(await lintFile(root, 'both/a.ts', 'let a = 1;\n')).toEqual({ diagnostics: [] });
    expect(await lintFile(root, 'plain/a.ts', 'let a = 1;\n')).toEqual({ diagnostics: [] });
  });

  it('runs the project ruff with its --fix text', async () => {
    const r = await lintFile(root, 'py/x.py', 'import os\nx = 1\n');
    expect(r).toMatchObject({ diagnostics: [{ tool: 'ruff', rule: 'F401', fixable: true }], fixed: 'x = 1\n' });
  });
});
