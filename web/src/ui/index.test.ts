import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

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

// Biome's noRestrictedImports (biome.json) flags a file outside ui/ that imports one of these names from a file
// inside ui/; its importNamePattern lists them by hand, so this keeps it in step with the index.
const restricted = () => {
  const biome = JSON.parse(readFileSync(join(src, '../../biome.json'), 'utf8'));
  for (const o of biome.overrides)
    for (const p of o.linter?.rules?.style?.noRestrictedImports?.options?.patterns ?? [])
      if (p.group?.includes('**/ui/**')) return new Set<string>(p.importNamePattern.slice(1, -1).split('|'));
  return new Set<string>();
};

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

  it('has the deep import lint rule list every name the index exports', () => {
    expect([...restricted()].sort(), 'set importNamePattern in biome.json to these names').toEqual(
      [...names].filter(Boolean).sort(),
    );
  });
});
