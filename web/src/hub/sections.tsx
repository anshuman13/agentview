import { useState, type ReactNode } from 'react';
import { save, stored } from '../ui/util';
import { ShowAll } from '../ui';

export function SectionHead({
  title,
  count,
  action,
  className = '',
  id,
}: {
  title: string;
  count?: number;
  action?: ReactNode;
  className?: string;
  id?: string;
}) {
  const text = (
    <>
      {title}
      {count != null && <> · {count}</>}
    </>
  );
  return action ? (
    <div id={id} className={`as-section ov-queue-top ${className}`.trim()}>
      <span>{text}</span>
      {action}
    </div>
  ) : (
    <div id={id} className={`as-section ${className}`.trim()}>
      {text}
    </div>
  );
}

export function useFold(id: string, remember = true) {
  const key = `codex.fold.${id}`;
  const [open, setOpen] = useState(() => remember && stored<boolean>(key, false));
  const toggle = () => {
    if (remember) save(key, !open);
    setOpen(!open);
  };
  return { open, onToggle: toggle };
}

const SHOWN = 5;

export function Capped<T>({
  items,
  render,
  limit = SHOWN,
}: {
  items: T[];
  render: (item: T, i: number) => ReactNode;
  limit?: number;
}) {
  const [more, setMore] = useState(false);
  return (
    <>
      {(more ? items : items.slice(0, limit)).map(render)}
      {items.length > limit && (
        <ShowAll count={items.length} open={more} className="ov-more" onClick={() => setMore(!more)} />
      )}
    </>
  );
}
