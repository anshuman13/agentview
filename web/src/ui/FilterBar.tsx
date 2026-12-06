import type { ComponentPropsWithRef, KeyboardEvent, ReactNode } from 'react';
import { Icon } from './Icon';
import { SegmentedControl, type SegmentOption } from './SegmentedControl';
import { cx } from './util';

export type Filter = { key: string; label: string };

// The filter words of a query (in `keys`, any case, each once) and the other words with single spaces; a trailing
// space after typed text stays so typing carries on.
export function splitFilters(query: string, keys: readonly string[]): { on: string[]; text: string } {
  const key = (w: string) => keys.find((x) => x === w.toLowerCase());
  const words = query.split(/\s+/).filter(Boolean);
  const on = [...new Set(words.map(key).filter((k): k is string => !!k))];
  const rest = words.filter((w) => !key(w));
  const trailing = /\s$/.test(query) && rest.length > 0 && !key(words[words.length - 1]);
  return { on, text: rest.join(' ') + (trailing ? ' ' : '') };
}

// The query back from its filter words and the typed text.
export const joinFilters = (on: readonly string[], text: string) => [...on, text].filter(Boolean).join(' ');

// The one filter row: a SegmentedControl for the type when there is one, then toggle chips that show a check when on.
export function FilterBar<T extends string>({
  type,
  filters = [],
  on = [],
  onToggle,
  label = 'Filters',
  className,
}: {
  type?: { label: string; options: readonly SegmentOption<T>[]; value: T; onChange: (value: T) => void };
  filters?: readonly Filter[];
  on?: readonly string[];
  onToggle?: (key: string) => void;
  label?: string;
  className?: string;
}) {
  return (
    <div className={cx('fb', className)}>
      {type && <SegmentedControl {...type} />}
      {filters.length > 0 && (
        <div className="fb-chips" role="group" aria-label={label}>
          {filters.map((f) => (
            <FilterChip key={f.key} on={on.includes(f.key)} onClick={() => onToggle?.(f.key)}>
              {f.label}
            </FilterChip>
          ))}
        </div>
      )}
    </div>
  );
}

// One toggle chip of a FilterBar, for a filter that stands alone: a check when on, aria-pressed.
export function FilterChip({
  on,
  className,
  type = 'button',
  children,
  ...rest
}: { on?: boolean; children?: ReactNode } & Omit<ComponentPropsWithRef<'button'>, 'children'>) {
  return (
    <button type={type} className={cx('fb-chip', on && 'on', className)} aria-pressed={!!on} {...rest}>
      {on && <Icon name="check" small />}
      {children}
    </button>
  );
}

// A search field that shows the active filters as removable tokens before the typed text. Backspace at the start
// removes the last token; the token buttons keep focus in the field.
export function TokenField({
  tokens,
  onRemove,
  icon = 'search',
  end,
  className,
  onKeyDown,
  ...input
}: {
  tokens: readonly Filter[];
  onRemove: (key: string) => void;
  icon?: string | null;
  className?: string;
  end?: ReactNode;
} & ComponentPropsWithRef<'input'>) {
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e);
    const el = e.currentTarget;
    if (
      e.defaultPrevented ||
      e.key !== 'Backspace' ||
      !tokens.length ||
      el.selectionStart !== 0 ||
      el.selectionEnd !== 0
    )
      return;
    e.preventDefault();
    onRemove(tokens[tokens.length - 1].key);
  };
  return (
    <label className={cx('tf', className)}>
      {icon && <Icon name={icon} small />}
      {tokens.map((t) => (
        <span key={t.key} className="tf-token">
          {t.label}
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Remove ${t.label}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onRemove(t.key)}
          >
            <Icon name="close" small />
          </button>
        </span>
      ))}
      <input {...input} className="tf-input" onKeyDown={key} />
      {end}
    </label>
  );
}
