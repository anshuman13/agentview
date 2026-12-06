import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { supportsAnchor, useAnchor } from '../a11y';
import { cx } from '../util';

export type Placement = 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end';
export type PopoverTrigger = {
  ref: Ref<HTMLButtonElement>;
  onClick: () => void;
  'aria-expanded': boolean;
  'aria-controls': string;
  'aria-haspopup': 'dialog';
  style?: CSSProperties;
};

// A CSS anchor name from a React id (":r1:" is not a valid dashed ident).
export const anchorName = (id: string) => `--pop-${id.replace(/[^a-zA-Z0-9_-]/g, '')}`;

// A non-modal box beside its trigger on the `popover` attribute: the top layer, light dismiss (Esc and a press
// outside) and focus back on the trigger come from the platform; CSS anchor positioning places it, useAnchor when the
// browser lacks it. `trigger` renders the button with the props it needs; `inline` shows it open in the page (docs).
export function Popover({
  trigger,
  label,
  placement = 'bottom-start',
  width = 320,
  inline,
  open: shown,
  onOpenChange,
  children,
  className,
}: {
  trigger?: (props: PopoverTrigger) => ReactNode;
  label: string;
  placement?: Placement;
  width?: number;
  inline?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [own, setOwn] = useState(false);
  const open = shown ?? own;
  const name = anchorName(id);
  const fallback = useAnchor(inline || supportsAnchor() ? undefined : button, width, open);

  useEffect(() => {
    const el = box.current;
    if (!el || inline || !el.showPopover) return;
    const on = el.matches(':popover-open');
    if (open && !on) el.showPopover();
    else if (!open && on) el.hidePopover();
  }, [open, inline]);

  useEffect(() => {
    const el = box.current;
    if (!el || inline) return;
    const toggle = (e: Event) => {
      const now = (e as ToggleEvent).newState === 'open';
      setOwn(now);
      onOpenChange?.(now);
      const at = document.activeElement;
      if (!now && (!at || at === document.body || el.contains(at))) button.current?.focus({ preventScroll: true });
    };
    el.addEventListener('toggle', toggle);
    return () => el.removeEventListener('toggle', toggle);
  }, [inline, onOpenChange]);

  const set = (next: boolean) => {
    if (shown === undefined) setOwn(next);
    onOpenChange?.(next);
  };
  return (
    <>
      {trigger?.({
        ref: button,
        onClick: () => set(!open),
        'aria-expanded': open,
        'aria-controls': id,
        'aria-haspopup': 'dialog',
        style: { anchorName: name } as CSSProperties,
      })}
      <div
        ref={box}
        id={id}
        popover={inline ? undefined : 'auto'}
        role="dialog"
        aria-label={label}
        className={cx('ui-popover', `ui-popover-${placement}`, inline && 'ui-popover-inline', className)}
        style={{ positionAnchor: name, width, ...fallback } as CSSProperties}
      >
        {children}
      </div>
    </>
  );
}
