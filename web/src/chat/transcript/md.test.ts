import { describe, expect, it } from 'bun:test';
import { md, mdNoFiles, renderBlocks, splitBlocks } from './md';

// Chat replies go into dangerouslySetInnerHTML, and a fetched page can steer what a reply says. Every tag the
// renderers emit must carry no handler, no script URL and no element that runs or loads anything.
const tags = (html: string) => html.match(/<[a-z][^>]*>/gi) ?? [];
const attrs = (tag: string) => [...tag.matchAll(/\s([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], m[2] ?? '']);

function expectInert(html: string) {
  for (const tag of tags(html)) {
    expect(tag).not.toMatch(/^<(script|img|iframe|object|embed|form|style|svg\s+on)/i);
    for (const [name, value] of attrs(tag)) {
      expect(name).not.toMatch(/^on/i);
      if (name === 'href' || name === 'src') expect(value).toMatch(/^(#|https?:|mailto:)/i);
    }
  }
}

const render = (text: string) => {
  const blocks = splitBlocks(text);
  return [
    md.parse(text, { async: false }) as string,
    mdNoFiles.parse(text, { async: false }) as string,
    ...(blocks ? [renderBlocks(blocks)] : []),
  ];
};

const PAYLOADS = [
  '<img src=x onerror=alert(1)>',
  'before <img src=x onerror=alert(1)> after',
  '<script>alert(1)</script>',
  'text <script>alert(1)</script>',
  '<a href="javascript:alert(1)">x</a>',
  '<svg onload=alert(1)></svg>',
  '[x](javascript:alert(1))',
  '[x](JAVASCRIPT:alert(1))',
  '[x]( javascript:alert(1))',
  '[x](data:text/html;base64,PHNjcmlwdD4=)',
  '[x][r]\n\n[r]: javascript:alert(1)',
  '<javascript:alert(1)>',
  '[<img src=x onerror=alert(1)>](https://example.com)',
  '[x](https://example.com/"onmouseover="alert(1))',
  '![x](javascript:alert(1))',
  '![x](data:image/png;base64,iVBORw0KGgo=)',
  '![x" onerror="alert(1)](https://example.com/a.png)',
  '`./a" onclick="x.ts`',
  '[x](./a"b.md)',
];

describe('chat markdown sanitizing', () => {
  for (const payload of PAYLOADS)
    it(`leaves ${JSON.stringify(payload)} inert`, () => {
      for (const html of render(payload)) expectInert(html);
    });

  it('shows raw html as text', () => {
    expect(md.parse('<script>alert(1)</script>', { async: false })).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(md.parse('a <img src=x onerror=alert(1)> b', { async: false })).toContain(
      'a &lt;img src=x onerror=alert(1)&gt; b',
    );
  });

  it('turns script and data links and images into dead links', () => {
    for (const text of ['[x](javascript:alert(1))', '[x](data:text/html,x)', '![x](data:image/png;base64,AA==)'])
      expect(md.parse(text, { async: false })).toBe('<p><a href="#" target="_blank" rel="noreferrer">x</a></p>\n');
  });

  it('keeps a fence lang with quotes and > inside its attribute', () => {
    const html = md.parse('```js" onmouseover="alert(1)><img src=x>\nx\n```', { async: false }) as string;
    expectInert(html);
    expect(html).toContain('data-lang="js&quot; onmouseover=&quot;alert(1)&gt;&lt;img src=x&gt;"');
  });

  it('keeps a mermaid source with quotes and > inside data-src', () => {
    const html = md.parse('```mermaid\nA["x"] --> B>"<img src=x onerror=1>"]\n```', { async: false }) as string;
    expect(html).toBe(
      '<div class="md-diagram" data-src="A[&quot;x&quot;] --&gt; B&gt;&quot;&lt;img src=x onerror=1&gt;&quot;]"></div>',
    );
  });
});
