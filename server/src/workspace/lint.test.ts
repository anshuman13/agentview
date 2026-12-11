import { expect, it } from 'bun:test';
import { parseBiomeReport } from './lint.js';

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
