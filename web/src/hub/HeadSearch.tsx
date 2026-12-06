import { useReducer, type FocusEvent, type RefObject } from 'react';
import { cssVars } from '../ui';
import { SearchPanel } from './Search';
import { QueryField } from './tasks/TaskSearch';
import '../styles/features/wiki.css';

export type HeadState = { query: string; open: boolean };
export type HeadEvent = { type: 'focus' | 'blur' | 'escape' | 'pick' } | { type: 'type'; query: string };
export const HEAD_CLOSED: HeadState = { query: '', open: false };

export function headSearch(s: HeadState, e: HeadEvent): HeadState {
  if (e.type === 'focus') return { ...s, open: true };
  if (e.type === 'type') return { query: e.query, open: true };
  if (e.type === 'blur') return s.query.trim() ? s : HEAD_CLOSED;
  return HEAD_CLOSED;
}

export const useHeadSearch = () => useReducer(headSearch, HEAD_CLOSED);

type Props = {
  state: HeadState;
  send: (e: HeadEvent) => void;
  field: RefObject<HTMLInputElement | null>;
  layer: RefObject<HTMLDivElement | null>;
};

// Focus that stays on the field or moves into the layer keeps it open; anywhere else is a blur.
const blur =
  ({ send, field, layer }: Omit<Props, 'state'>) =>
  (e: FocusEvent) => {
    const to = e.relatedTarget as Node | null;
    if (to && (to === field.current || layer.current?.contains(to))) return;
    send({ type: 'blur' });
  };

// The desktop header's search field; its results show in HeadLayer under the header.
export function HeadSearch(p: Props) {
  return (
    <QueryField
      className="hs-field"
      ref={p.field}
      type="search"
      enterKeyHint="search"
      query={p.state.query}
      placeholder="Search"
      aria-label="Search everything"
      onFocus={() => p.send({ type: 'focus' })}
      onBlur={blur(p)}
      onQuery={(query) => p.send({ type: 'type', query })}
    />
  );
}

export function HeadLayer({ top, ...p }: Props & { top: number }) {
  const close = (type: 'escape' | 'pick') => {
    p.send({ type });
    p.field.current?.blur();
  };
  return (
    <div
      className="hs-layer wk narrow"
      ref={p.layer}
      style={cssVars({ '--top': `${top}px` })}
      onMouseDown={(e) => e.preventDefault()}
      onBlur={blur(p)}
    >
      <div className="wk-scroll">
        <div className="mt-page">
          <SearchPanel
            query={p.state.query}
            setQuery={(query) => p.send({ type: 'type', query })}
            field={p.field}
            onEscape={() => close('escape')}
            onPick={() => close('pick')}
          />
        </div>
      </div>
    </div>
  );
}
