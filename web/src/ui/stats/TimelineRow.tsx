import type { ReactNode } from 'react';
import { Pressable } from '../Button';
import { Icon } from '../Icon';
import { cx } from '../util';

// One step of an itinerary or activity: the time in a fixed column, a dot on the rail, the title and one muted meta
// line (components/data.css `.tl`). The rail joins consecutive rows; `last` ends it. With onClick the whole row is
// the target.
export function TimelineRow({
  time,
  title,
  meta,
  icon,
  last,
  selected,
  onClick,
  className,
}: {
  time: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  icon?: string;
  last?: boolean;
  selected?: boolean;
  onClick?: () => void;
  className?: string;
}) {
  const body = (
    <>
      <span className="tl-time">{time}</span>
      <span className="tl-rail" aria-hidden>
        {icon ? <Icon name={icon} small /> : <span className="tl-dot" />}
      </span>
      <span className="tl-text">
        <span className="tl-title">{title}</span>
        {meta != null && <span className="tl-meta">{meta}</span>}
      </span>
    </>
  );
  const cls = cx('tl', last && 'tl-last', selected && 'tl-selected', className);
  return onClick ? (
    <Pressable className={cls} aria-current={selected || undefined} onClick={onClick}>
      {body}
    </Pressable>
  ) : (
    <div className={cls}>{body}</div>
  );
}
