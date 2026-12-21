import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { GAPS } from './Layout';
import { Heading, Link } from './Text';

const html = renderToStaticMarkup;

describe('gaps', () => {
  it('has a gap rule for every step, each a --space-* token', () => {
    const css = readFileSync(new URL('../styles/components/layout.css', import.meta.url), 'utf8');
    const tokens = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');
    for (const g of GAPS.filter((g) => g !== '0')) {
      expect(css.replace(/\s+/g, ' ')).toContain(`.ui-gap-${g} { gap: var(--space-${g}); }`);
      expect(tokens).toContain(`--space-${g}:`);
    }
  });
});

describe('Text, Heading and Link', () => {
  it('picks the element from level and the look from role', () => {
    expect(html(<Heading>Tasks</Heading>)).toBe('<h2 class="ui-heading ui-heading-title">Tasks</h2>');
    expect(html(<Heading level={1} />)).toBe('<h1 class="ui-heading ui-heading-large-title"></h1>');
    expect(html(<Heading level={3} />)).toContain('ui-heading-headline');
    expect(html(<Heading level={4} />)).toContain('<h4 class="ui-heading ui-heading-section"');
    expect(html(<Heading level={3} role="title" />)).toBe('<h3 class="ui-heading ui-heading-title"></h3>');
  });

  it('renders an anchor; external opens a new tab safely', () => {
    expect(html(<Link href="/x">Open</Link>)).toBe('<a href="/x" class="ui-link">Open</a>');
    expect(
      html(
        <Link href="https://a.no" external quiet>
          A
        </Link>,
      ),
    ).toBe('<a href="https://a.no" class="ui-link ui-link-quiet" target="_blank" rel="noopener noreferrer">A</a>');
  });
});
