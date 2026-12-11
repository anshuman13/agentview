// biome-ignore-all lint/suspicious/noTemplateCurlyInString: VS Code snippet bodies use ${1:x}
import { describe, expect, it } from 'bun:test';
import { BUILTIN_SNIPPETS, cmTemplate, inScope, snippetsFor, vsLang } from './snippetBody';

describe('cmTemplate', () => {
  it('converts tab stops, placeholders, choices and the final stop', () => {
    expect(cmTemplate('console.log($1);$0')).toBe('console.log(${1});${0}');
    expect(cmTemplate('for (${1:i}; $1 < ${2:n})')).toBe('for (${1:i}; ${1} < ${2:n})');
    expect(cmTemplate('${1|one,two|} $2')).toBe('${1:one} ${2}');
  });

  it('escapes literal braces and keeps escaped dollars', () => {
    expect(cmTemplate('function f() {\n\t$0\n}')).toBe('function f() \\{\n\t${0}\n\\}');
    expect(cmTemplate('`\\${x}` $1')).toBe('`$\\{x\\}` ${1}');
  });

  it('flattens nested placeholders and fills variables', () => {
    expect(cmTemplate('${1:a ${2:b}}')).toBe('${1:a b}');
    expect(
      cmTemplate('// $TM_FILENAME ${TM_FILENAME_BASE} ${NOPE:dflt} $UNKNOWN', {
        TM_FILENAME: 'a.ts',
        TM_FILENAME_BASE: 'a',
      }),
    ).toBe('// a.ts a dflt UNKNOWN');
    expect(cmTemplate('${1/(.*)/${1:/upcase}/}')).toBe('${1}');
  });
});

describe('scope', () => {
  it('maps paths to VS Code language ids and filters by scope', () => {
    expect(vsLang('src/a.tsx')).toBe('typescriptreact');
    expect(vsLang('README.md')).toBe('markdown');
    expect(vsLang('x.unknownext')).toBe('plaintext');
    expect(inScope({ name: 'a', prefix: ['a'], body: '' }, 'css')).toBe(true);
    expect(inScope({ name: 'a', prefix: ['a'], body: '', scope: ['typescript'] }, 'css')).toBe(false);
  });

  it('lists project snippets first, then the built-in ones for the language', () => {
    const own = { name: 'Mine', prefix: ['mine'], body: '$0', scope: ['markdown'] };
    expect(snippetsFor('a.md', [own]).map((s) => s.prefix[0])).toEqual(['mine', 'code', 'link']);
    expect(snippetsFor('a.ts', [own]).map((s) => s.prefix[0])).toEqual(['log', 'for', 'foreach', 'if', 'fn', 'imp']);
    expect(snippetsFor('a.css', [])).toEqual([]);
    expect(BUILTIN_SNIPPETS.every((s) => !cmTemplate(s.body).includes('$}'))).toBe(true);
  });
});
