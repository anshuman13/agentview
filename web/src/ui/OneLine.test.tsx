import { describe, expect, it } from 'bun:test';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OneLine, OneLineView, oneLineToggle } from './OneLine';

const LONG = 'web/src/chat/transcript/build/TaskLines.tsx';
const noop = () => {
  // The test reads the markup; the toggle is checked through oneLineToggle.
};

// The span a OneLineView renders, inside its Tooltip when it has one.
const span = (el: ReactElement) => {
  const props = el.props as { children: ReactElement; onClick?: () => void };
  return props.onClick ? el : props.children;
};

describe('OneLine', () => {
  it('shows a cut text in full in a Tooltip and opens to wrap on click', () => {
    let open = false;
    const view = () =>
      OneLineView({
        children: LONG,
        cut: true,
        open,
        onToggle: () => {
          open = oneLineToggle({ cut: true, open });
        },
      });
    const cut = renderToStaticMarkup(view());
    expect(cut).toContain('role="tooltip"');
    expect(cut).toMatch(new RegExp(`role="tooltip"[^>]*>${LONG}<`));
    expect(cut).toContain('aria-expanded="false"');
    (span(view()).props as { onClick: () => void }).onClick();
    const opened = renderToStaticMarkup(view());
    expect(opened).toContain('ui-oneline-open');
    expect(opened).not.toContain('role="tooltip"');
    (span(view()).props as { onClick: () => void }).onClick();
    expect(renderToStaticMarkup(view())).not.toContain('ui-oneline-open');
  });

  it('is plain text with no Tooltip or toggle when it fits', () => {
    const s = renderToStaticMarkup(
      <OneLineView cut={false} open={false} onToggle={noop}>
        Composer.tsx
      </OneLineView>,
    );
    expect(s).toBe('<span class="ui-oneline">Composer.tsx</span>');
    expect(oneLineToggle({ cut: false, open: false })).toBe(false);
    expect(renderToStaticMarkup(<OneLine>Composer.tsx</OneLine>)).toBe('<span class="ui-oneline">Composer.tsx</span>');
  });

  it('leaves the route to the row inRow: Tooltip only, no toggle', () => {
    const s = renderToStaticMarkup(
      <OneLineView cut open={false} inRow onToggle={noop}>
        {LONG}
      </OneLineView>,
    );
    expect(s).toContain('role="tooltip"');
    expect(s).not.toContain('role="button"');
    expect(oneLineToggle({ cut: true, open: false, inRow: true })).toBe(false);
  });

  it('uses full for the Tooltip when the text is not a string', () => {
    const s = renderToStaticMarkup(
      <OneLineView cut open={false} full={LONG} onToggle={noop}>
        <b>TaskLines.tsx</b>
      </OneLineView>,
    );
    expect(s).toMatch(new RegExp(`role="tooltip"[^>]*>${LONG}<`));
  });
});
