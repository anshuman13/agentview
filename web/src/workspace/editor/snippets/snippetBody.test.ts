// biome-ignore-all lint/suspicious/noTemplateCurlyInString: VS Code snippet bodies use ${1:x}
import { describe, expect, it } from 'bun:test';
import { cmTemplate } from './snippetBody';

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
});
