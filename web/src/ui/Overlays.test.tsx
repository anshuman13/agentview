import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { Button, IconButton } from './Button';
import { Confirm } from './overlays/Confirm';
import { Dialog } from './overlays/Dialog';
import { anchorName, Popover } from './overlays/Popover';
import { hideToast, holdToast, Toast, toast, TOAST_MS, useToast } from './overlays/Toast';
import { showsTooltip, Tooltip } from './overlays/Tooltip';

const html = renderToStaticMarkup;
const attr = (s: string, name: string) => s.match(new RegExp(`${name}="([^"]*)"`))?.[1];

describe('Dialog', () => {
  it('is a native dialog labelled by its title and described by its detail', () => {
    const s = html(
      <Dialog title="Rename list" detail="A short name" onClose={() => {}} actions={<Button>Save</Button>}>
        Body
      </Dialog>,
    );
    expect(s).toStartWith('<dialog');
    expect(s).toContain('aria-modal="true"');
    expect(s).not.toContain(' open=""');
    expect(attr(s, 'aria-labelledby')).toBe(attr(s.split('ui-dialog-title"')[1], 'id'));
    expect(attr(s, 'aria-describedby')).toBe(attr(s.split('ui-dialog-detail"')[1], 'id'));
    expect(s).toContain('class="ui-dialog ui-dialog-md ui-dialog-plain"');
    expect(s).toContain('class="ui-dialog-actions"');
  });

  it('has sizes, the alert role, an icon tone and a static form for docs', () => {
    for (const size of ['sm', 'lg'] as const)
      expect(html(<Dialog size={size} title="t" onClose={() => {}} />)).toContain(`ui-dialog-${size}`);
    const alert = html(<Dialog alert icon="warning" tone="warn" title="Delete?" onClose={() => {}} />);
    expect(alert).toContain('role="alertdialog"');
    expect(alert).toContain('ui-dialog-icon ui-dialog-warn');
    const inline = html(<Dialog modal={false} title="t" onClose={() => {}} />);
    expect(inline).toContain(' open=""');
    expect(inline).toContain('ui-dialog-static');
    expect(inline).not.toContain('aria-modal');
  });

  it('passes close to function slots', () => {
    const s = html(
      <Dialog title="t" onClose={() => {}} actions={(close) => <Button onClick={close}>{typeof close}</Button>} />,
    );
    expect(s).toContain('>function</span></button>');
  });
});

describe('Confirm', () => {
  it('is an alertdialog with Cancel and a destructive verb, primary when neutral or asking for a value', () => {
    const s = html(
      <Confirm
        title="Delete this list?"
        detail="Its tasks move to Inbox"
        action="Delete"
        run={async () => {}}
        onClose={() => {}}
      />,
    );
    expect(s).toContain('role="alertdialog"');
    expect(s).toContain('ui-dialog-warn');
    expect(s).toMatch(/bt-secondary[^>]*><span class="bt-label">Cancel</);
    expect(s).toMatch(/bt-danger[^>]*><span class="bt-label">Delete</);
    const named = html(
      <Confirm
        title="Rename"
        detail=""
        action="Rename"
        input={{ value: '', placeholder: 'Name' }}
        run={async () => {}}
        onClose={() => {}}
      />,
    );
    expect(named).toContain('ui-dialog-neutral');
    expect(named).toContain('class="ui-dialog-input"');
    expect(named).toMatch(/bt-primary[^>]*disabled=""[^>]*><span class="bt-label">Rename</);
  });
});

describe('Popover', () => {
  it('wires the trigger to a labelled popover box anchored by name', () => {
    const s = html(
      <Popover label="Filters" trigger={(t) => <button {...t}>Open</button>}>
        Body
      </Popover>,
    );
    const box = s.split('<div')[1];
    expect(attr(s, 'aria-controls')).toBe(attr(box, 'id'));
    expect(s).toContain('aria-expanded="false"');
    expect(s).toContain('aria-haspopup="dialog"');
    expect(box).toContain('popover="auto"');
    expect(box).toContain('role="dialog"');
    expect(box).toContain('aria-label="Filters"');
    expect(box).toContain('ui-popover ui-popover-bottom-start');
    expect(attr(s, 'style')).toContain('anchor-name:--pop-');
    expect(anchorName(':r1:')).toBe('--pop-r1');
  });

  it('has placements and an inline form without the popover attribute', () => {
    expect(
      html(
        <Popover label="x" placement="top-end">
          b
        </Popover>,
      ),
    ).toContain('ui-popover-top-end');
    const inline = html(
      <Popover label="x" inline>
        b
      </Popover>,
    );
    expect(inline).not.toContain('popover=');
    expect(inline).toContain('ui-popover-inline');
  });
});

describe('Tooltip', () => {
  it('describes the child with its text through aria-describedby', () => {
    const s = html(
      <Tooltip text="Opens in a new tab">
        <button>Docs</button>
      </Tooltip>,
    );
    expect(attr(s, 'aria-describedby')).toBe(attr(s.split('<span')[1], 'id'));
    expect(s).toMatch(/<span id="[^"]+" role="tooltip" popover="manual" class="ui-tooltip ui-tooltip-top"/);
    expect(
      html(
        <Tooltip text="t" placement="bottom">
          <button>b</button>
        </Tooltip>,
      ),
    ).toContain('ui-tooltip-bottom');
    expect(
      html(
        <Tooltip text="t" describe={false}>
          <button>b</button>
        </Tooltip>,
      ),
    ).not.toContain('aria-describedby');
  });

  it('shows on mouse hover and keyboard focus, never on touch', () => {
    expect(showsTooltip({ type: 'pointer', pointerType: 'mouse' })).toBe(true);
    expect(showsTooltip({ type: 'pointer', pointerType: 'touch' })).toBe(false);
    expect(showsTooltip({ type: 'pointer', pointerType: 'pen' })).toBe(false);
    expect(showsTooltip({ type: 'focus' }, true)).toBe(true);
    expect(showsTooltip({ type: 'focus' }, false)).toBe(false);
  });

  it('carries the IconButton label without a title attribute', () => {
    const s = html(<IconButton icon="trash" label="Delete" />);
    expect(s).toContain('aria-label="Delete"');
    expect(s).not.toContain('title=');
    expect(s).toContain('role="tooltip"');
    expect(s).not.toContain('aria-describedby');
    expect(html(<IconButton icon="sync" label="Sync" title="Sync now from the calendar" />)).toContain(
      'aria-describedby',
    );
  });
});

describe('Toast', () => {
  it('is a polite status region with the text, tone and action', () => {
    const s = html(<Toast text="Task done" action="Undo" tone="ok" />);
    expect(s).toContain('role="status"');
    expect(s).toContain('aria-live="polite"');
    expect(s).toContain('class="ui-toast ui-toast-ok"');
    expect(s).toContain('codicon-pass');
    expect(s).toMatch(/bt-ghost[^>]*><span class="bt-label">Undo</);
    expect(html(<Toast />)).toBe(
      '<div class="ui-toast-region" role="status" aria-live="polite" aria-atomic="true"></div>',
    );
    expect(html(<Toast text="x" inline />)).toContain('ui-toast-region ui-toast-inline');
  });
});

describe('toast()', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    hideToast();
    vi.useRealTimers();
  });
  const now = () => {
    let v: ReturnType<typeof useToast> = null;
    function Probe() {
      v = useToast();
      return null;
    }
    html(<Probe />);
    return v as ReturnType<typeof useToast>;
  };

  it('turns undo into an Undo action, hides after TOAST_MS and never runs it itself', () => {
    const undo = vi.fn();
    toast('Done', { undo });
    expect(now()).toMatchObject({ text: 'Done', tone: 'default', action: { label: 'Undo', run: undo } });
    vi.advanceTimersByTime(TOAST_MS - 1);
    expect(now()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(now()).toBeNull();
    expect(undo).not.toHaveBeenCalled();
  });

  it('replaces the last toast and restarts the timer', () => {
    toast('one');
    vi.advanceTimersByTime(3000);
    toast('two', { tone: 'err', ms: 2000 });
    expect(now()).toMatchObject({ text: 'two', tone: 'err' });
    vi.advanceTimersByTime(2000);
    expect(now()).toBeNull();
  });

  it('stops while hovered, focused or in the background and resumes with the time left', () => {
    toast('held');
    vi.advanceTimersByTime(1000);
    holdToast('hover', true);
    holdToast('window', true);
    vi.advanceTimersByTime(20000);
    holdToast('hover', false);
    vi.advanceTimersByTime(20000);
    expect(now()).not.toBeNull();
    holdToast('window', false);
    vi.advanceTimersByTime(TOAST_MS - 1001);
    expect(now()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(now()).toBeNull();
  });
});
