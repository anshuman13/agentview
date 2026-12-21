import { describe, expect, it } from 'bun:test';
import { EditorState, type Extension } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { allScopes, scopeChain, stickyLines } from './scopes';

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
  it('lists every symbol with its depth for Go to Symbol', () => {
    expect(allScopes(s).map((x) => `${x.depth} ${x.name}`)).toEqual([
      '0 Shop',
      '1 open',
      '0 Item',
      '0 total',
      '0 main',
    ]);
  });
  it('pins at most the given number of lines', () => {
    expect(stickyLines(s, 5, 1)).toEqual([2]);
  });
});
