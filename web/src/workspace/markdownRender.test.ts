import { describe, expect, it } from 'bun:test';
import { frontmatter, resolve, toHtml } from './markdownRender';

describe('toHtml', () => {
  it('turns a closed mermaid block into a diagram placeholder and leaves other code as code', () => {
    const { html } = toHtml('# Spec\n\n```mermaid\nflowchart LR\nA --> B\n```\n\n```ts\nconst a = 1;\n```\n');
    expect(html).toContain('<div class="md-diagram" data-src="flowchart LR\nA --&gt; B"></div>');
    expect(html).toContain('<code data-lang="ts">');
  });

  it('wraps each block with its offset in the file, after the frontmatter', () => {
    const text = '---\ntitle: x\n---\n# A\n\npara\n';
    const { html, blocks } = toHtml(text);
    expect(html).toContain('<table class="doc-meta">');
    expect(blocks.map((b) => text.slice(b.start, b.start + b.raw.length))).toEqual(blocks.map((b) => b.raw));
    expect(blocks[0].raw.startsWith('# A')).toBe(true);
  });
});

describe('resolve', () => {
  it('resolves links relative to the file and from the repo root', () => {
    expect(resolve('docs/a/b.md', '../c.md')).toBe('docs/c.md');
    expect(resolve('docs/a/b.md', './img/x.png')).toBe('docs/a/img/x.png');
    expect(resolve('docs/a/b.md', '/README.md')).toBe('README.md');
  });
});

describe('frontmatter', () => {
  it('splits a leading frontmatter block into a meta table and leaves text without one alone', () => {
    const { meta, body } = frontmatter('---\nname: "a <b>"\n---\nbody');
    expect(meta).toBe('<table class="doc-meta"><tbody><tr><th>name</th><td>a &lt;b&gt;</td></tr></tbody></table>');
    expect(body).toBe('body');
    expect(frontmatter('# no meta')).toEqual({ meta: '', body: '# no meta' });
  });
});
