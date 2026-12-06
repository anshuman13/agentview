import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { rovingNext } from './a11y';
import { cx } from './util';

export type SegmentOption<T extends string = string> = { value: T; label: ReactNode; count?: number };

// One pick from 2 to 6 short options on a 26px track; the picked one sits on the thumb. A radiogroup with one tab
// stop: Left, Right, Home and End move and pick, as native radios do.
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  block,
  className,
}: {
  label: string;
  block?: boolean;
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = rovingNext(
      e.key,
      options.findIndex((o) => o.value === value),
      options.length,
      { orientation: 'horizontal' },
    );
    if (next < 0) return;
    e.preventDefault();
    onChange(options[next].value);
    box.current?.querySelectorAll<HTMLElement>('[role=radio]')[next]?.focus();
  };
  return (
    <div
      ref={box}
      role="radiogroup"
      aria-label={label}
      className={cx('seg', block && 'seg-block', className)}
      onKeyDown={key}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            className="seg-item"
            onClick={() => onChange(o.value)}
          >
            {o.label}
            {o.count != null && <span className="seg-count">{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
