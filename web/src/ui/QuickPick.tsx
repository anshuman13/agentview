import { useEffect, useId, useRef, useState } from 'react';
import { Back } from '../app/touch/back';
import { touch } from '../app/touch/touch';
import { Icon } from './Icon';
import { anchorPosition, rovingNext, useReturnFocus } from './a11y';

type PickItem = { value: string; label: string; detail?: string; disabled?: boolean };

export function QuickPick({ title, note, items, current, anchor, extra, onPick, onClose }: {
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
  const [idx, setIdx] = useState(Math.max(0, items.findIndex((i) => i.value === current)));
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  useReturnFocus();
  useEffect(() => { if (!touch()) input.current?.focus(); }, []);
  const results = [...items.filter((i) => (i.label + ' ' + (i.detail ?? '')).toLowerCase().includes(q.toLowerCase())), ...(extra?.(q.trim()) ?? [])];

  return (
    <div className={`overlay ${anchor ? 'anchored' : ''}`} onClick={onClose}>
      <Back close={onClose} />
      <div
        className="switcher"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={anchor && anchorPosition(anchor, { width: window.innerWidth, height: window.innerHeight })}
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={input}
          value={q}
          placeholder={title}
          aria-label={title}
          aria-controls={id}
          aria-activedescendant={results[idx] ? `${id}-${idx}` : undefined}
          onChange={(e) => { setQ(e.target.value); setIdx(0); }}
          onKeyDown={(e) => {
            const next = ['ArrowDown', 'ArrowUp'].includes(e.key) ? rovingNext(e.key, idx, results.length, { wrap: false }) : -1;
            if (e.key === 'Escape') onClose();
            else if (next >= 0) setIdx(next);
            else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { if (results[idx] && !results[idx].disabled) onPick(results[idx].value); }
            else return;
            e.preventDefault();
          }}
        />
        {note && <p className="muted small pick-note">{note}</p>}
        <ul id={id} role="listbox" aria-label={title}>
          {results.map((i, n) => (
            <li key={i.value} id={`${id}-${n}`} role="option" aria-selected={n === idx} aria-disabled={i.disabled} className={`${n === idx ? 'active' : ''}${i.disabled ? ' muted' : ''}`} onClick={() => !i.disabled && onPick(i.value)}>
              <span>{i.label}</span>
              {i.detail && <span className="muted small detail">{i.detail}</span>}
              {i.value === current && (anchor ? <span className="check"><Icon name="check" /><span className="sr-only">current</span></span> : <span className="tag">current</span>)}
            </li>
          ))}
          {results.length === 0 && <li className="muted" role="presentation">No matches</li>}
        </ul>
      </div>
    </div>
  );
}
