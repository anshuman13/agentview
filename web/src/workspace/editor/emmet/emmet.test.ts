// biome-ignore-all lint/suspicious/noTemplateCurlyInString: snippet templates hold ${1} fields
import { describe, expect, test } from 'bun:test';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { EditorState } from '@codemirror/state';
import { emmet, emmetAt, expandAbbr } from './emmet';

const LANGS = {
  'a.html': html(),
  'a.tsx': javascript({ jsx: true, typescript: true }),
  'a.ts': javascript({ typescript: true }),
  'a.css': css(),
};

function at(path: keyof typeof LANGS, doc: string) {
  const pos = doc.indexOf('|');
  const state = EditorState.create({ doc: doc.replace('|', ''), extensions: [LANGS[path], emmet(path)] });
  return emmetAt(state, pos);
}

describe('emmetAt', () => {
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
  test('escapes the wrapped text in the snippet template', () => {
    const out = expandAbbr('p', 'jsx', ['{`${a}`}']);
    expect(out?.preview).toBe('<p>{`${a}`}</p>');
    expect(out?.template).not.toContain('${a}');
  });
});
