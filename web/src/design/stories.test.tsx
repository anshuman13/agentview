import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import './storyMocks';

const { DesignPage } = await import('./Site');
const { COMPONENTS } = await import('./docs');
const { DEMOS } = await import('./pages');
const { TOKEN_GROUPS, parseTokens, tokensIn } = await import('./tokens');
const ui = await import('../ui');

const HEADING_NAMES: Record<string, string | null> = { 'Section header': 'Section', 'Grouped list': null };

const doc = readFileSync(fileURLToPath(new URL('../../../docs/design-system.md', import.meta.url)), 'utf8');
const docPrimitives = () => {
  const components = doc.split(/^## Components$/m)[1]?.split(/^## /m)[0] ?? '';
  const names = [...components.matchAll(/^### (.+)$/gm)].map((m) => {
    const heading = m[1].replace(/\s*\(.*\)$/, '').trim();
    return heading in HEADING_NAMES ? HEADING_NAMES[heading] : heading.split(' ')[0];
  });
  return [...new Set(names.filter((n): n is string => !!n))];
};

const render = (slug: string, theme = 'dark') => {
  document.documentElement.dataset.theme = theme;
  return renderToStaticMarkup(<DesignPage path={`/design/${slug}`} />);
};

const componentExports = Object.entries(ui)
  .filter(([name, v]) => typeof v === 'function' && /^[A-Z]/.test(name))
  .map(([name]) => name);

describe('design site', () => {
  it('shows the overview for /design and unknown slugs, linking every page', () => {
    for (const slug of ['', 'nope']) {
      const html = render(slug);
      expect(html).toContain('data-page="overview"');
      for (const p of [...TOKEN_GROUPS, ...COMPONENTS]) expect(html).toContain(`href="/design/${p.slug}"`);
    }
  });

  it('has a page for every component the ui index exports', () => {
    expect(componentExports).toEqual(expect.arrayContaining(['Button', 'ListRow', 'Menu', 'Dialog']));
    for (const name of componentExports) {
      const page = COMPONENTS.find((c) => c.exports.includes(name));
      expect(page, `${name} has no page: add it to exports in web/src/design/docs.ts`).toBeDefined();
      expect(DEMOS[page!.slug], `${page!.slug} has no demo in design/pages`).toBeDefined();
    }
    for (const c of COMPONENTS)
      for (const name of c.exports)
        expect(componentExports, `${c.slug} covers ${name}, which ui/index.ts does not export`).toContain(name);
  });

  it('documents exactly the own props of each component', () => {
    for (const c of COMPONENTS)
      if (c.keys) expect(c.props.map((p) => p.name).sort(), c.name).toEqual([...c.keys].sort());
  });

  for (const theme of ['light', 'dark']) {
    it(`renders each component page with a demo, props table and Do / Don't in the ${theme} theme`, () => {
      for (const c of COMPONENTS) {
        const html = render(c.slug, theme);
        expect(html, c.slug).not.toContain('hit an error');
        expect(html, c.slug).toContain(`data-page="${c.slug}"`);
        expect(html, `${c.slug} demo is empty`).toMatch(/<div class="ds-block"><[a-z]/);
        const table = html.split('<table class="ds-props">')[1]?.split('</table>')[0] ?? '';
        expect(table, `${c.slug} has no props table`).not.toBe('');
        for (const p of c.props) expect(table, `${c.slug} prop ${p.name}`).toContain(`<code>${p.name}</code>`);
        expect(html, c.slug).toContain('class="ds-do"');
        expect(html, c.slug).toContain('class="ds-dont"');
      }
    });
  }

  it('has a page for every primitive in docs/design-system.md and a section for every page', () => {
    const primitives = docPrimitives();
    expect(primitives).toEqual(expect.arrayContaining(['Button', 'ListRow', 'SectionHeader', 'IconButton']));
    for (const name of primitives)
      expect(
        COMPONENTS.some((c) => c.name === name || c.exports.includes(name)),
        `${name} in docs/design-system.md has no page`,
      ).toBe(true);
    for (const c of COMPONENTS)
      expect(primitives, `${c.name} has no section under Components in docs/design-system.md`).toContain(c.name);
  });

  it('lists every grouped token on its token page', () => {
    const all = parseTokens(readFileSync(fileURLToPath(new URL('../styles/tokens.css', import.meta.url)), 'utf8'));
    expect(all).toEqual(
      expect.arrayContaining([
        '--space-8',
        '--r-dialog',
        '--elev-3',
        '--t-quick',
        '--text-body',
        '--accent-text',
        '--h-control',
        '--page-w',
      ]),
    );
    expect(TOKEN_GROUPS.flatMap((g) => tokensIn(g.slug)).sort()).toEqual([...all].sort());
    for (const g of TOKEN_GROUPS) {
      const html = render(g.slug);
      expect(html, g.slug).toContain(`data-page="${g.slug}"`);
      for (const name of tokensIn(g.slug))
        expect(html, `${name} missing from /design/${g.slug}`).toContain(`<code>${name}</code>`);
      expect(html, g.slug).toContain('class="ds-do"');
    }
  });

  it('puts the layout tokens on the spacing page', () => {
    for (const name of [
      '--h-nav',
      '--h-control',
      '--page-w',
      '--column-w',
      '--field-w',
      '--avatar-md',
      '--toast-offset',
    ])
      expect(tokensIn('spacing')).toContain(name);
  });
});
