import { describe, expect, it } from 'bun:test';
import type { LintDiagnostic } from '../../../../shared/protocol.js';
import { disableComment, keepEditsIn } from './lintRule.js';

const diag = (line: number, rule: string, tool?: 'ruff' | 'eslint'): LintDiagnostic => ({
  line,
  col: 1,
  endLine: line,
  endCol: 2,
  message: '',
  severity: 'warning',
  rule,
  fixable: true,
  ...(tool ? { tool } : {}),
});

it('keeps only the fixes that touch the diagnostic lines', () => {
  const text = 'let a = 1;\nlet b = 2;\nexport { a, b };\n';
  const fixed = 'const a = 1;\nconst b = 2;\nexport { a, b };\n';
  expect(keepEditsIn(text, fixed, 2, 2)).toBe('let a = 1;\nconst b = 2;\nexport { a, b };\n');
  expect(keepEditsIn('a\nb\nc', 'a\nb\nx\nc', 2, 2)).toBe('a\nb\nx\nc');
  expect(keepEditsIn('a\nb\nc\nd', 'a\nb\nc\nx\nd', 1, 1)).toBe('a\nb\nc\nd');
});

describe('disableComment', () => {
  it('adds and merges biome-ignore above the line, with the caret at the reason', () => {
    const text = 'function f() {\n  let a = 1;\n}';
    const r = disableComment(text, diag(2, 'lint/style/useConst'), '/p/a.ts');
    expect(r.fixed).toBe('function f() {\n  // biome-ignore lint/style/useConst: \n  let a = 1;\n}');
    expect(r.fixed.slice(0, r.caret)).toEndWith('useConst: ');
    const merged = disableComment(r.fixed, diag(3, 'lint/suspicious/noX'), '/p/a.ts');
    expect(merged.fixed).toContain('  // biome-ignore lint/style/useConst lint/suspicious/noX: \n  let a');
    expect(merged.fixed.slice(0, merged.caret)).toEndWith('noX');
    expect(disableComment(merged.fixed, diag(3, 'lint/suspicious/noX'), '/p/a.ts').fixed).toBe(merged.fixed);
    expect(disableComment('a {}', diag(1, 'lint/x/y'), '/p/a.css').fixed).toBe('/* biome-ignore lint/x/y:  */\na {}');
  });

  it('adds and merges eslint-disable-next-line, keeping its description', () => {
    const r = disableComment('let a = 1;', diag(1, 'prefer-const', 'eslint'), '/p/a.js');
    expect(r).toEqual({ fixed: '// eslint-disable-next-line prefer-const\nlet a = 1;', caret: 40 });
    const text = '  // eslint-disable-next-line eqeqeq -- legacy\n  if (a == 1) {}';
    expect(disableComment(text, diag(2, 'no-empty', 'eslint'), '/p/a.js').fixed).toBe(
      '  // eslint-disable-next-line eqeqeq, no-empty -- legacy\n  if (a == 1) {}',
    );
  });

  it('adds and merges a trailing noqa for ruff', () => {
    const r = disableComment('import os\nx = 1\n', diag(1, 'F401', 'ruff'), '/p/x.py');
    expect(r).toEqual({ fixed: 'import os  # noqa: F401\nx = 1\n', caret: 23 });
    expect(disableComment('import os  # noqa: E501\n', diag(1, 'F401', 'ruff'), '/p/x.py').fixed).toBe(
      'import os  # noqa: E501, F401\n',
    );
    expect(disableComment('import os  # noqa\n', diag(1, 'F401', 'ruff'), '/p/x.py').fixed).toBe('import os  # noqa\n');
  });
});
