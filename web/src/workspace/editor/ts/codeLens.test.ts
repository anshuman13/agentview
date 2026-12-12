import { describe, expect, it } from 'bun:test';
import type { TsSymbol } from '../../../../../shared/protocol';
import { lensTargets } from './codeLens';

const sym = (name: string, kind: string, depth = 0, modifiers?: string): TsSymbol => ({
  name,
  kind,
  line: 1,
  col: 1,
  depth,
  ...(modifiers && { modifiers }),
});

describe('lensTargets', () => {
  const symbols = [
    sym('Shape', 'interface', 0, 'export'),
    sym('area', 'method', 1),
    sym('Base', 'class', 0, 'export,abstract'),
    sym('draw', 'method', 1, 'abstract'),
    sym('size', 'property', 1),
    sym('limit', 'const', 0, 'export'),
    sym('local', 'const', 0),
    sym('helper', 'function', 0),
    sym('inner', 'function', 1),
    sym('Kind', 'type', 0, 'export'),
  ];
  const names = (kinds: { references: boolean; implementations: boolean }) =>
    lensTargets(symbols, kinds).map((t) => `${t.kind}:${t.name}`);

  it('picks functions, classes, interfaces, methods and exported constants for references', () => {
    expect(names({ references: true, implementations: false })).toEqual([
      'references:Shape',
      'references:area',
      'references:Base',
      'references:draw',
      'references:limit',
      'references:helper',
    ]);
  });

  it('picks interfaces and abstract classes and members for implementations', () => {
    expect(names({ references: false, implementations: true })).toEqual([
      'implementations:Shape',
      'implementations:Base',
      'implementations:draw',
    ]);
  });

  it('puts both lenses on an interface when both are on', () => {
    expect(names({ references: true, implementations: true }).slice(0, 2)).toEqual([
      'references:Shape',
      'implementations:Shape',
    ]);
  });
});
