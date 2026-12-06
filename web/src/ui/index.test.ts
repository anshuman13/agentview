import { describe, expect, it } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';

const src = join(import.meta.dir, '..');
const uiDir = join(src, 'ui');

// Names the index exports, per ui module it re-exports them from.
const exported = () => {
  const index = readFileSync(join(uiDir, 'index.ts'), 'utf8');
  const names = new Set<string>();
  for (const m of index.matchAll(/^export \{([^}]*)\} from '\.\/[^']+';/gm))
    for (const s of m[1].split(',')) names.add(s.trim().replace(/^type /, ''));
  for (const m of index.matchAll(/^export \* from '(\.\/[^']+)';/gm)) {
    const sub = readFileSync(join(uiDir, m[1], 'index.ts'), 'utf8');
    for (const n of sub.matchAll(/^export \{([^}]*)\}/gm))
      for (const s of n[1].split(',')) names.add(s.trim().replace(/^type /, ''));
  }
  return names;
};

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sources(join(dir, e.name))
      : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)
        ? [join(dir, e.name)]
        : [],
  );

export function deepImports(file: string, text: string, names: Set<string>) {
  const out: string[] = [];
  for (const m of text.matchAll(/import (?:type )?\{([^}]*)\} from '([^']+)'/g)) {
    const target = resolve(dirname(file), m[2]);
    if (!m[2].startsWith('.') || !target.startsWith(uiDir + '/') || target === join(uiDir, 'index')) continue;
    for (const spec of m[1]
      .split(',')
      .map(
        (s) =>
          s
            .trim()
            .replace(/^type /, '')
            .split(/\s+as\s+/)[0],
      )
      .filter(Boolean))
      if (names.has(spec)) out.push(`${relative(src, file)}: ${spec} from ${m[2]}`);
  }
  return out;
}

describe('ui index', () => {
  const names = exported();

  it('exports the primitives and their Props types', () => {
    for (const n of [
      'Button',
      'IconButton',
      'ListRow',
      'SectionHeader',
      'Menu',
      'Badge',
      'Skeleton',
      'Confirm',
      'QuickPick',
      'useRovingFocus',
    ])
      expect(names).toContain(n);
    const index = readFileSync(join(uiDir, 'index.ts'), 'utf8');
    for (const m of index.matchAll(/^import \{([^}]*)\} from '\.\/(?:\w+\/)?[A-Z]/gm))
      for (const n of m[1].split(',').map((s) => s.trim()))
        expect(index, `${n}Props`).toContain(`export type ${n}Props =`);
  });

  it('finds a deep import', () => {
    expect(
      deepImports(
        join(src, 'codex/X.tsx'),
        "import { Button, Pressable } from '../ui/Button';\nimport { cx } from '../ui/util';\nimport { Row } from '../ui';",
        names,
      ),
    ).toEqual(['codex/X.tsx: Button from ../ui/Button', 'codex/X.tsx: Pressable from ../ui/Button']);
  });

  it('has features import components from ui, never from a file inside it', () => {
    const bad = sources(src)
      .filter((f) => !f.startsWith(uiDir + '/'))
      .flatMap((f) => deepImports(f, readFileSync(f, 'utf8'), names));
    expect(bad, 'import these from the ui index instead').toEqual([]);
  });
});
