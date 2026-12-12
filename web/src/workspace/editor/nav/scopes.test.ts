import { describe, expect, it } from 'bun:test';
import { EditorState, type Extension } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { markdown } from '@codemirror/lang-markdown';
import { allScopes, scopeChain, stickyLines, topScopes } from './scopes';

function state(doc: string, lang: Extension) {
  const s = EditorState.create({ doc, extensions: lang });
  ensureSyntaxTree(s, doc.length, 5000);
  return s.update({}).state;
}
const at = (s: EditorState, text: string) => s.doc.toString().indexOf(text);
const names = (list: { name: string; icon: string }[]) => list.map((x) => `${x.icon.slice(7)} ${x.name}`);

const TS = `import x from 'y';
export class Shop {
  open(day: number) {
    if (day) {
      return 1;
    }
  }
}
interface Item { id: string }
const total = (a: number) => {
  return a * 2;
};
function main() {}
`;

describe('scopes in TypeScript', () => {
  const s = state(TS, javascript({ typescript: true }));
  it('chains class and method at the caret', () => {
    expect(names(scopeChain(s, at(s, 'return 1')))).toEqual(['class Shop', 'method open']);
  });
  it('treats an arrow function constant as a function', () => {
    expect(names(scopeChain(s, at(s, 'a * 2')))).toEqual(['function total']);
  });
  it('lists every symbol with its depth for Go to Symbol', () => {
    expect(allScopes(s).map((x) => `${x.depth} ${x.name}`)).toEqual([
      '0 Shop',
      '1 open',
      '0 Item',
      '0 total',
      '0 main',
    ]);
  });
  it('lists the top-level symbols, inside an export too', () => {
    expect(names(topScopes(s))).toEqual(['class Shop', 'interface Item', 'function total', 'function main']);
  });
  it('pins the headers above the top line', () => {
    expect(stickyLines(s, 5)).toEqual([2, 3]);
    expect(stickyLines(s, 2)).toEqual([]);
    expect(stickyLines(s, 1)).toEqual([]);
  });
  it('finds an exported class from the export keyword', () => {
    expect(names(scopeChain(s, at(s, 'export class')))).toEqual(['class Shop']);
  });
  it('pins at most the given number of lines', () => {
    expect(stickyLines(s, 5, 1)).toEqual([2]);
  });
});

describe('scopes in Python', () => {
  const s = state('class Cart:\n    def add(self):\n        pass\n\ndef run():\n    pass\n', python());
  it('marks a function inside a class as a method', () => {
    expect(names(scopeChain(s, at(s, 'pass')))).toEqual(['class Cart', 'method add']);
  });
  it('lists the top-level symbols', () => {
    expect(names(topScopes(s))).toEqual(['class Cart', 'function run']);
  });
});

describe('scopes in Markdown', () => {
  const md = '# Guide\n\nIntro\n\n## Setup\n\nSteps\n\n### Keys\n\nText\n\n## Use\n\nMore\n';
  const s = state(md, markdown());
  it('nests headings by level', () => {
    expect(scopeChain(s, at(s, 'Text')).map((x) => x.name)).toEqual(['Guide', 'Setup', 'Keys']);
    expect(scopeChain(s, at(s, 'More')).map((x) => x.name)).toEqual(['Guide', 'Use']);
  });
  it('lists every heading with its depth', () => {
    expect(topScopes(s).map((x) => [x.name, x.depth])).toEqual([
      ['Guide', 0],
      ['Setup', 1],
      ['Keys', 2],
      ['Use', 1],
    ]);
  });
});
