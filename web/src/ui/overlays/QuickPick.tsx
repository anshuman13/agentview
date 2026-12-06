import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Icon } from '../Icon';
import { anchorPosition, rovingNext, useReturnFocus } from '../a11y';

type PickItem = { value: string; label: string; detail?: string; disabled?: boolean };

export function QuickPick({
  title,
  note,
  items,
  current,
  anchor,
  extra,
  onPick,
  onClose,
}: {
  title: string;
  note?: string;
  extra?: (q: string) => PickItem[];
  anchor?: DOMRect;
  items: PickItem[];
  current?: string | null;
  onPick: (value: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(
    Math.max(
      0,
      items.findIndex((i) => i.value === current),
    ),
  );
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  useReturnFocus();
  useEffect(() => {
    input.current?.focus();
  }, []);
  const results = [
    ...items.filter((i) => (i.label + ' ' + (i.detail ?? '')).toLowerCase().includes(q.toLowerCase())),
    ...(extra?.(q.trim()) ?? []),
  ];

  return (
    <Overlay
      label={title}
      className="switcher"
      anchored={!!anchor}
      position={anchor && anchorPosition(anchor, { width: window.innerWidth, height: window.innerHeight })}
      onClose={onClose}
    >
      <input
        ref={input}
        value={q}
        placeholder={title}
        aria-label={title}
        aria-controls={id}
        aria-activedescendant={results[idx] ? `${id}-${idx}` : undefined}
        onChange={(e) => {
          setQ(e.target.value);
          setIdx(0);
        }}
        onKeyDown={(e) => {
          const next = ['ArrowDown', 'ArrowUp'].includes(e.key)
            ? rovingNext(e.key, idx, results.length, { wrap: false })
            : -1;
          if (e.key === 'Escape') onClose();
          else if (next >= 0) setIdx(next);
          else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            if (results[idx] && !results[idx].disabled) onPick(results[idx].value);
          } else return;
          e.preventDefault();
        }}
      />
      {note && <p className="muted small pick-note">{note}</p>}
      <Listbox id={id} aria-label={title}>
        {results.map((i, n) => (
          <li
            key={i.value}
            id={`${id}-${n}`}
            role="option"
            aria-selected={n === idx}
            aria-disabled={i.disabled}
            className={`${n === idx ? 'active' : ''}${i.disabled ? ' muted' : ''}`}
            onClick={() => !i.disabled && onPick(i.value)}
          >
            <span>{i.label}</span>
            {i.detail && <span className="muted small detail">{i.detail}</span>}
            {i.value === current &&
              (anchor ? (
                <span className="check">
                  <Icon name="check" />
                  <span className="sr-only">current</span>
                </span>
              ) : (
                <span className="tag">current</span>
              ))}
          </li>
        ))}
      </Listbox>
      {!results.length && (
        <div className="pick-empty" role="status">
          No matching results
        </div>
      )}
    </Overlay>
  );
}

// A panel over a dimmed page that a press outside, Back or Esc closes (Esc inside the panel is the caller's, Esc before
// focus reaches it closes it here): the shell of QuickPick,
// the command palette and the shortcuts sheet. Focus goes back to its opener when it closes.
export function Overlay({
  label,
  className,
  anchored,
  position,
  onClose,
  children,
}: {
  label: string;
  className?: string;
  anchored?: boolean;
  position?: CSSProperties;
  onClose: () => void;
  children?: ReactNode;
}) {
  useReturnFocus();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !box.current?.contains(e.target as Node)) close.current();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);
  return (
    <div className={`overlay ${anchored ? 'anchored' : ''}`} onClick={onClose}>
      <div
        ref={box}
        className={className}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        style={position}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

// The option list of a combobox: the field keeps focus and points at an option with aria-activedescendant.
export function Listbox(props: ComponentPropsWithRef<'ul'>) {
  return <ul role="listbox" {...props} />;
}
