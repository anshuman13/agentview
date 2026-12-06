import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import '../storyMocks';

const { DesignPage, NAV } = await import('../Site');
const { GUIDES, exampleIds, parseGuide } = await import('./index');
const { EXAMPLES } = await import('./examples');

const dir = fileURLToPath(new URL('../../../../docs/design/', import.meta.url));
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.md'))
  .map((f) => f.slice(0, -3))
  .sort();
const doc = readFileSync(fileURLToPath(new URL('../../../../docs/design-system.md', import.meta.url)), 'utf8');

describe('design guidelines', () => {
  it('has every docs/design guide in the Guidelines nav and linked from docs/design-system.md', () => {
    expect(files).toEqual(
      expect.arrayContaining([
        'principles',
        'voice',
        'layout',
        'hierarchy',
        'colour-usage',
        'iconography',
        'motion-usage',
        'accessibility',
        'patterns',
        'templates',
      ]),
    );
    const nav = NAV.find((g) => g.label === 'Guidelines')!.pages.map((p) => p.slug);
    expect([...nav].sort()).toEqual(files);
    for (const slug of files)
      expect(doc, `docs/design-system.md does not link design/${slug}.md`).toContain(`(design/${slug}.md)`);
  });

  it('gives every guide a do and dont pair whose examples exist', () => {
    for (const g of GUIDES) {
      expect(g.source, g.slug).toMatch(/^```do$/m);
      expect(g.source, g.slug).toMatch(/^```dont$/m);
      expect(
        parseGuide(g.source).some((p) => p.kind === 'pair'),
        `${g.slug} has no do block followed by a dont block`,
      ).toBe(true);
      for (const id of exampleIds(g.source))
        expect(EXAMPLES[id], `${g.slug} names example ${id}, which guides/examples.tsx does not export`).toBeDefined();
    }
  });

  it('parses text and live examples into pairs', () => {
    const parts = parseGuide(
      '# T\n\nIntro\n\n```do\nexample: calm-row\n```\n\n```dont\nYou are currently away\n```\n\nAfter\n',
    );
    expect(parts).toEqual([
      { kind: 'md', text: 'Intro\n\n' },
      { kind: 'pair', good: { id: 'calm-row' }, bad: { text: 'You are currently away' } },
      { kind: 'md', text: '\nAfter\n' },
    ]);
  });

  for (const theme of ['light', 'dark']) {
    it(`renders each guide page with its prose and Do / Don't in the ${theme} theme`, () => {
      document.documentElement.dataset.theme = theme;
      for (const g of GUIDES) {
        const html = renderToStaticMarkup(<DesignPage path={`/design/${g.slug}`} />);
        expect(html, g.slug).toContain(`data-page="${g.slug}"`);
        expect(html, g.slug).not.toContain('hit an error');
        expect(html, g.slug).not.toContain('Missing example');
        expect(html, g.slug).toContain('class="ds-do"');
        expect(html, g.slug).toContain('class="doc ds-guide"');
        expect(html, g.slug).not.toContain('.md"');
      }
    });
  }
});

describe('page templates', () => {
  it('renders the four templates from real components on the templates guide', async () => {
    const { TEMPLATES } = await import('./examples');
    const html = renderToStaticMarkup(<DesignPage path="/design/templates" />);
    for (const name of Object.keys(TEMPLATES)) expect(html, name).toContain(`data-template="${name}"`);
    expect(Object.keys(TEMPLATES)).toEqual(['list', 'detail', 'settings', 'sheet']);
    expect(html).toContain('class="lr lr-nav"');
    expect(html).not.toContain('role="dialog"');
  });
});
