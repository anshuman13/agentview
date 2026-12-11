import { expect, it } from 'bun:test';
import { parseBiomeReport, parseRuffReport } from './lint.js';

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
