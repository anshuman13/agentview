import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { GAPS, Inline, Stack } from './Layout';
import { Heading, Link, Text } from './Text';

const html = renderToStaticMarkup;

describe('Stack and Inline', () => {
  it('map gap step names to classes', () => {
    expect(
      html(
        <Stack>
          <span />
        </Stack>,
      ),
    ).toBe('<div class="ui-stack ui-gap-12"><span></span></div>');
    expect(html(<Stack gap="24" align="center" as="section" />)).toBe(
      '<section class="ui-stack ui-gap-24 ui-align-center"></section>',
    );
    expect(html(<Inline />)).toBe('<div class="ui-inline ui-gap-8"></div>');
    expect(html(<Inline gap="4" wrap justify="between" align="baseline" />)).toBe(
      '<div class="ui-inline ui-gap-4 ui-wrap ui-justify-between ui-align-baseline"></div>',
    );
  });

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
  it('sets the type role and tone', () => {
    expect(html(<Text>Hi</Text>)).toBe('<p class="ui-text ui-text-body">Hi</p>');
    expect(
      html(
        <Text role="meta" tone="danger" as="span" truncate>
          x
        </Text>,
      ),
    ).toBe('<span class="ui-text ui-text-meta ui-tone-danger ui-truncate">x</span>');
    for (const role of ['caption', 'label', 'reading'] as const)
      expect(html(<Text role={role} />)).toContain(`ui-text-${role}`);
    for (const tone of ['muted', 'ok'] as const) expect(html(<Text tone={tone} />)).toContain(`ui-tone-${tone}`);
  });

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
