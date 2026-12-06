import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'bun:test';
import { Button, IconButton, SplitButton } from './Button';
import { ListRow, RowList } from './ListRow';
import { SectionHeader } from './SectionHeader';
import { placeTip } from './overlays/Tooltip';
import { placeMenu } from './a11y';

const html = renderToStaticMarkup;
const view = { width: 1280, height: 800 };

describe('ListRow', () => {
  it('draws icon, label, description and the trailing slot with rest content and actions', () => {
    const s = html(
      <ListRow
        icon="file"
        label="login.ts"
        description="src"
        trailing="M"
        actions={<IconButton icon="add" label="Stage" />}
      />,
    );
    expect(s).toMatch(/^<div role="treeitem" tabindex="-1" aria-selected="false" class="lr lr-tree"/);
    expect(s).toContain('<span class="lr-icon"><i aria-hidden="true" class="codicon codicon-file icon"></i></span>');
    expect(s).toContain('<span class="lr-label">login.ts</span>');
    expect(s).toContain('<span class="lr-desc">src</span>');
    expect(s).toMatch(
      /<span class="lr-trail"><span class="lr-rest">M<\/span><span class="lr-acts"><button[^>]*aria-label="Stage"/,
    );
  });

  it('has the nav size, indent, a twistie only when expanded is set, and the selected state', () => {
    const s = html(<ListRow size="nav" indent={2} expanded={false} label="src" selected />);
    expect(s).toContain('class="lr lr-nav selected"');
    expect(s).toContain('aria-selected="true"');
    expect(s).toContain('aria-expanded="false"');
    expect(s).toContain('--lr-indent:2');
    expect(s).toContain('codicon-chevron-right');
    expect(html(<ListRow label="a" />)).not.toContain('codicon-chevron');
    expect(html(<ListRow label="a" />)).not.toContain('lr-trail');
  });

  it('keeps the tooltip empty until it shows, so the label is in the markup once', () => {
    const s = html(<ListRow label="short" tip="src/short" />);
    expect(s).toMatch(/role="tooltip"[^>]*><\/span>/);
    expect(s).not.toContain('src/short');
  });

  it('adds a More button for a menu, in the actions slot', () => {
    const s = html(<ListRow label="a" trailing="M" menu={<span>Rename</span>} />);
    expect(s).toMatch(
      /<span class="lr-acts"><button[^>]*aria-label="More"[^>]*aria-haspopup="menu" aria-expanded="false"/,
    );
    expect(s).not.toContain('Rename');
  });

  it('sits in a RowList tree with a label', () => {
    expect(
      html(
        <RowList label="Files">
          <ListRow label="a" />
        </RowList>,
      ),
    ).toMatch(/^<div role="tree" aria-label="Files" class="lr-list">/);
  });
});

describe('SectionHeader', () => {
  it('is a fold button with count, meta and actions when it folds', () => {
    const s = html(
      <SectionHeader
        label="Changes"
        count={3}
        meta="main"
        actions={<IconButton icon="add" label="Stage All" />}
        open
        onToggle={() => {}}
      />,
    );
    expect(s).toMatch(
      /^<div class="sh"><button type="button" class="sh-head" aria-expanded="true"><i[^>]*codicon-chevron-down/,
    );
    expect(s).toContain('<span class="sh-meta">main</span><span class="sh-count">3</span>');
    expect(s).toContain('<span class="sh-acts">');
  });

  it('is plain text without onToggle', () => {
    expect(html(<SectionHeader label="Files" />)).toBe(
      '<div class="sh"><div class="sh-head"><span class="sh-label">Files</span></div></div>',
    );
  });
});

describe('Button', () => {
  it('has the three variants and the small size', () => {
    for (const v of ['primary', 'secondary', 'ghost'] as const)
      expect(html(<Button variant={v}>Go</Button>)).toContain(`class="bt bt-${v}"`);
    expect(html(<Button small>Go</Button>)).toContain('class="bt bt-secondary bt-sm"');
  });

  it('spins and disables while loading', () => {
    const s = html(
      <Button icon="check" loading>
        Commit
      </Button>,
    );
    expect(s).toContain('disabled=""');
    expect(s).toContain('aria-busy="true"');
    expect(s).toContain('codicon-loading');
    expect(s).toContain('codicon-modifier-spin');
  });

  it('SplitButton pairs the primary action with a menu button', () => {
    const s = html(<SplitButton label="Commit" icon="check" onClick={() => {}} menu={() => null} />);
    expect(s).toMatch(/^<div class="bt-split"><button type="button" class="bt bt-primary"/);
    expect(s).toMatch(
      /<button type="button" class="bt bt-primary bt-split-more" aria-label="More actions" aria-haspopup="menu" aria-expanded="false"/,
    );
  });
});

describe('IconButton', () => {
  it('names the button with its label and shows it as the tooltip', () => {
    const s = html(<IconButton icon="refresh" label="Refresh" toolbar on />);
    expect(s).toMatch(/^<button type="button" aria-label="Refresh" aria-pressed="true" class="ib ib-toolbar on"/);
    expect(s).toContain('role="tooltip"');
    expect(s).not.toContain('aria-describedby');
  });
});

describe('placeTip', () => {
  const anchor = { left: 100, right: 120, top: 300, bottom: 320 };
  const tip = { width: 80, height: 20 };

  it('centres above the trigger, or below for placement bottom', () => {
    expect(placeTip(anchor, tip, view)).toEqual({ left: 70, top: 276, side: 'top' });
    expect(placeTip(anchor, tip, view, 'bottom')).toEqual({ left: 70, top: 324, side: 'bottom' });
  });

  it('flips at the top and bottom edges and clamps at the sides', () => {
    expect(placeTip({ left: 100, right: 120, top: 4, bottom: 24 }, tip, view).side).toBe('bottom');
    expect(placeTip({ left: 100, right: 120, top: 776, bottom: 796 }, tip, view, 'bottom').side).toBe('top');
    expect(placeTip({ left: 0, right: 20, top: 300, bottom: 320 }, tip, view).left).toBe(2);
    expect(placeTip({ left: 1270, right: 1280, top: 300, bottom: 320 }, tip, view).left).toBe(1198);
  });
});

describe('placeMenu', () => {
  const menu = { width: 200, height: 120 };

  it('opens below with left edges aligned', () => {
    expect(placeMenu({ left: 100, right: 120, top: 100, bottom: 120 }, menu, view)).toEqual({
      left: 100,
      top: 120,
      origin: 'top left',
    });
  });

  it('flips above when it does not fit below and aligns right edges at the right side', () => {
    expect(placeMenu({ left: 1200, right: 1220, top: 740, bottom: 760 }, menu, view)).toEqual({
      left: 1020,
      top: 620,
      origin: 'bottom right',
    });
  });
});
