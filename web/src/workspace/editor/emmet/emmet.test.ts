// biome-ignore-all lint/suspicious/noTemplateCurlyInString: snippet templates hold ${1} fields
import { describe, expect, test } from 'bun:test';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { EditorSelection, EditorState } from '@codemirror/state';
import { emmet, emmetAt, expandAbbr, wrapRange } from './emmet';

const LANGS = {
  'a.html': html(),
  'a.tsx': javascript({ jsx: true, typescript: true }),
  'a.ts': javascript({ typescript: true }),
  'a.css': css(),
};

// The expansion at the '|' in doc.
function at(path: keyof typeof LANGS, doc: string) {
  const pos = doc.indexOf('|');
  const state = EditorState.create({ doc: doc.replace('|', ''), extensions: [LANGS[path], emmet(path)] });
  return emmetAt(state, pos);
}

describe('emmetAt', () => {
  test('HTML text expands with tab stops', () => {
    const e = at('a.html', '<body>\n  div.row>span*3|\n</body>');
    expect(e?.abbr).toBe('div.row>span*3');
    expect(e?.preview).toBe('<div class="row">\n\t<span></span>\n\t<span></span>\n\t<span></span>\n</div>');
    expect(e?.template).toContain('<span>${1}</span>');
    expect(e?.from).toBe('<body>\n  '.length);
  });

  test('JSX uses className and numbers items, in children and at an expression start', () => {
    expect(at('a.tsx', 'const A = () => <div>\n  ul>li.item$*2|\n</div>;')?.preview).toBe(
      '<ul>\n\t<li className="item1"></li>\n\t<li className="item2"></li>\n</ul>',
    );
    expect(at('a.tsx', 'const A = () => (\n  div.row|')?.preview).toBe('<div className="row"></div>');
  });

  test('CSS expands inside a rule block', () => {
    expect(at('a.css', '.a {\n  m10|\n}')?.preview).toBe('margin: 10px;');
    expect(at('a.css', 'm10|')).toBeNull();
    expect(at('a.css', '.a {\n  zzq|\n}')).toBeNull();
    expect(at('a.css', '.a {\n  background: var(--bg|);\n}')).toBeNull();
  });

  test('stays off in strings, comments, tags, TS code and plain identifiers', () => {
    expect(at('a.tsx', 'const s = "div.row|";')).toBeNull();
    expect(at('a.tsx', '// div.row|')).toBeNull();
    expect(at('a.tsx', 'const x = foo.bar|')).toBeNull();
    expect(at('a.ts', 'return div.row|')).toBeNull();
    expect(at('a.html', '<!-- div.row| -->')).toBeNull();
    expect(at('a.html', '<div class="a.b|"></div>')).toBeNull();
    expect(at('a.html', '<p>hello world|</p>')).toBeNull();
    expect(at('a.css', '.a { color: "m10|" }')).toBeNull();
  });
});

describe('wrap with abbreviation', () => {
  test('wraps the selected lines without their shared indent', () => {
    const doc = '<div>\n  <a>one</a>\n  <a>two</a>\n</div>';
    const state = EditorState.create({ doc, selection: EditorSelection.range(6, doc.lastIndexOf('</a>') + 4) });
    const range = wrapRange(state);
    expect(range).toEqual({ from: 8, to: doc.lastIndexOf('</a>') + 4, text: ['<a>one</a>', '<a>two</a>'] });
    expect(expandAbbr('ul>li*', 'html', range.text)?.preview).toBe(
      '<ul>\n\t<li><a>one</a></li>\n\t<li><a>two</a></li>\n</ul>',
    );
  });

  test('escapes the wrapped text in the snippet template', () => {
    const out = expandAbbr('p', 'jsx', ['{`${a}`}']);
    expect(out?.preview).toBe('<p>{`${a}`}</p>');
    expect(out?.template).not.toContain('${a}');
  });
});
