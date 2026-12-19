import { useLayoutEffect, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { Tooltip } from './overlays/Tooltip';
import { cx } from './util';

const isCut = (el: HTMLElement | null) => !!el && el.scrollWidth > el.clientWidth;

// What a click or Enter does: a cut text outside a row opens to wrap, and an open one folds back. Text that fits, and
// text in a row whose own target is the route, keep their state.
export const oneLineToggle = (s: { cut: boolean; open: boolean; inRow?: boolean }) =>
  !s.inRow && (s.cut || s.open) ? !s.open : s.open;

type ViewProps = {
  children: ReactNode;
  full?: string;
  cut: boolean;
  open: boolean;
  inRow?: boolean;
  className?: string;
  onToggle: () => void;
  textRef?: Ref<HTMLSpanElement>;
};

// The markup for a OneLine in a known state, kept apart so a test can render it without a browser.
export function OneLineView({ children, full, cut, open, inRow, className, onToggle, textRef }: ViewProps) {
  const text = full ?? (typeof children === 'string' ? children : undefined);
  const expands = !inRow && (cut || open);
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    onToggle();
  };
  const span = (
    <span
      ref={textRef}
      className={cx(
        'ui-oneline',
        cut && 'ui-oneline-cut',
        open && 'ui-oneline-open',
        inRow && 'ui-oneline-row',
        className,
      )}
      {...(expands && { role: 'button', tabIndex: 0, 'aria-expanded': open, onClick: onToggle, onKeyDown: key })}
    >
      {children}
    </span>
  );
  return cut && !open ? <Tooltip text={text}>{span}</Tooltip> : span;
}

// Text that must stay on one line (a tab, a status item, a chip, a chart label). When it is cut, its full text shows
// in a Tooltip on hover or keyboard focus, and a click or Enter opens it in place to wrap; a second one folds it. In a
// row that opens a page (`inRow`), the row is the route and only the Tooltip applies. Text that fits is plain text.
export function OneLine({
  children,
  full,
  inRow,
  className,
}: {
  children: ReactNode;
  full?: string;
  inRow?: boolean;
  className?: string;
}) {
  // A state, not a ref: the span remounts when the Tooltip comes and goes, and the measure must follow it.
  const [el, setEl] = useState<HTMLSpanElement | null>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: new text in a box of the same width fires no resize, so a text change measures again
  useLayoutEffect(() => {
    if (!el || open) return;
    const measure = () => setCut(isCut(el));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [el, children, open]);
  return (
    <OneLineView
      full={full}
      cut={cut}
      open={open}
      inRow={inRow}
      className={className}
      textRef={setEl}
      onToggle={() => setOpen((o) => oneLineToggle({ cut: isCut(el), open: o, inRow }))}
    >
      {children}
    </OneLineView>
  );
}
