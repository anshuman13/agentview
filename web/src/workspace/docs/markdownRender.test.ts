import { describe, expect, it } from 'bun:test';
import { clean, frontmatter, headingIndexAt, resolve, toHtml } from './markdownRender';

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

// Bun has no DOM, so clean() runs on a small element tree with just the calls it makes. The tree stands for what the
// browser parser built from the repo's markdown; these cases check clean()'s rules, not the parser.
type Kid = El | string;
class El {
  parent: El | null = null;
  kids: Kid[] = [];
  attributes: { name: string; value: string }[];
  constructor(
    readonly tagName: string,
    attrs: Record<string, string> = {},
    kids: Kid[] = [],
  ) {
    this.tagName = tagName.toUpperCase();
    this.attributes = Object.entries(attrs).map(([name, value]) => ({ name, value }));
    this.append(...kids);
  }
  append(...kids: Kid[]) {
    for (const k of kids) if (typeof k !== 'string') k.parent = this;
    this.kids.push(...kids);
  }
  get childNodes() {
    return this.kids;
  }
  getAttribute(name: string) {
    return this.attributes.find((a) => a.name === name)?.value ?? null;
  }
  setAttribute(name: string, value: string) {
    this.removeAttribute(name);
    this.attributes.push({ name, value });
  }
  removeAttribute(name: string) {
    this.attributes = this.attributes.filter((a) => a.name !== name);
  }
  replaceWith(...kids: Kid[]) {
    const parent = this.parent;
    if (!parent) return;
    for (const k of kids) if (typeof k !== 'string') k.parent = parent;
    parent.kids.splice(parent.kids.indexOf(this), 1, ...kids);
  }
  closest(tag: string): El | null {
    return this.tagName === tag.toUpperCase() ? this : (this.parent?.closest(tag) ?? null);
  }
  all(): El[] {
    return this.kids.flatMap((k) => (typeof k === 'string' ? [] : [k, ...k.all()]));
  }
  querySelectorAll(sel: string) {
    if (sel === '*') return this.all();
    if (sel === 'a[href]') return this.all().filter((e) => e.tagName === 'A' && e.getAttribute('href') !== null);
    if (/^[a-z]+$/.test(sel)) return this.all().filter((e) => e.tagName === sel.toUpperCase());
    return [];
  }
  get html(): string {
    const inner = this.kids.map((k) => (typeof k === 'string' ? k : k.html)).join('');
    const tag = this.tagName.toLowerCase();
    return `<${tag}${this.attributes.map((a) => ` ${a.name}="${a.value}"`).join('')}>${inner}</${tag}>`;
  }
}
const h = (tag: string, attrs: Record<string, string> = {}, ...kids: Kid[]) => new El(tag, attrs, kids);
const cleaned = (...kids: Kid[]) => {
  const root = h('root', {}, ...kids);
  clean(root as unknown as ParentNode, 'docs/a.md');
  return root.html.replace(/^<root>|<\/root>$/g, '');
};

describe('clean', () => {
  it('drops on* and style attributes and keeps the allowed ones', () => {
    expect(cleaned(h('p', { onclick: 'x()', style: 'background:url(x)', class: 'k', OnMouseOver: 'y' }, 'hi'))).toBe(
      '<p class="k">hi</p>',
    );
    expect(cleaned(h('img', { src: 'https://e.com/a.png', onerror: 'x()', alt: 'a' }))).toBe(
      '<img src="https://e.com/a.png" alt="a"></img>',
    );
  });

  it('unwraps svg and form and keeps their text, and drops iframe, script and style whole', () => {
    expect(cleaned(h('svg', { onload: 'x()' }, h('text', {}, 'label')))).toBe('label');
    expect(cleaned(h('form', { action: 'https://e.com' }, h('button', { formaction: 'x' }, 'Go')))).toBe(
      '<button>Go</button>',
    );
    expect(cleaned(h('iframe', { src: 'https://e.com', srcdoc: '<script>x()</script>' }, 'fallback'))).toBe('');
    expect(cleaned(h('script', {}, 'x()'), h('style', {}, 'p{}'), h('object', { data: 'x.swf' }))).toBe('');
  });

  it('removes script and data hrefs and image sources', () => {
    for (const href of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', 'vbscript:x', '//e.com'])
      expect(cleaned(h('a', { href }, 'x'))).toBe('<a>x</a>');
    expect(cleaned(h('img', { src: 'javascript:alert(1)' }))).toBe('<img loading="lazy"></img>');
    expect(cleaned(h('img', { src: 'data:image/svg+xml,<svg onload=x()>' }))).toBe('<img loading="lazy"></img>');
  });

  it('turns a leading-space script href into a repo link, never a script URL', () => {
    expect(cleaned(h('a', { href: ' javascript:alert(1)' }, 'x'))).toBe(
      '<a href="#" data-open="docs/ javascript:alert(1)">x</a>',
    );
  });

  it('opens web links in a new tab and repo links in the preview', () => {
    expect(cleaned(h('a', { href: 'https://e.com', target: '_self' }, 'x'))).toBe(
      '<a href="https://e.com" target="_blank" rel="noreferrer">x</a>',
    );
    expect(cleaned(h('a', { href: '../b.md#top' }, 'x'))).toBe('<a href="#" data-open="b.md">x</a>');
  });
});

describe('headingIndexAt', () => {
  const text = '---\n# not a heading\n---\n# A\n\n```sh\n# comment\n```\n## B\ntext\n';
  it('counts headings up to the line, skipping frontmatter and fenced code', () => {
    expect(headingIndexAt(text, 3)).toBe(-1);
    expect(headingIndexAt(text, 4)).toBe(0);
    expect(headingIndexAt(text, 8)).toBe(0);
    expect(headingIndexAt(text, 10)).toBe(1);
  });
});
