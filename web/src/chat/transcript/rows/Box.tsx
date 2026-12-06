import { useState, type ReactNode } from 'react';
import { Button, ListRow } from '../../../ui';
import { readBox, saveBox } from './boxOpen';

export const LinkAction = ({ label, title, onClick }: { label: string; title?: string; onClick: () => void }) => (
  <Button variant="ghost" small className="tr-link" aria-description={title} onClick={onClick}>
    {label}
  </Button>
);

// A transcript fold: one 22px row (twistie, icon, title, dimmed meta, state at rest and actions on hover) over its
// body, with no box around it. With onOpen the row has no body to fold: it opens the thing instead.
export function TranscriptBox({
  id,
  title,
  meta,
  state,
  icon,
  action,
  menu,
  onOpen,
  summary,
  defaultOpen = false,
  open: controlled,
  onToggle,
  className,
  children,
}: {
  id: string;
  title: ReactNode;
  meta?: ReactNode;
  state?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  menu?: ReactNode;
  onOpen?: () => void;
  summary?: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onToggle?: (open: boolean) => void;
  className?: string;
  children?: ReactNode;
}) {
  const [saved, setSaved] = useState(() => readBox(id, defaultOpen));
  const open = controlled ?? saved;
  const toggle =
    onOpen ??
    (() => {
      if (controlled === undefined) {
        saveBox(id, !open);
        setSaved(!open);
      }
      onToggle?.(!open);
    });
  return (
    <div
      className={`tr-box tr-act${open ? ' tr-open' : ''}${onOpen ? ' tr-leaf' : ''}${className ? ` ${className}` : ''}`}
    >
      <ListRow
        role="button"
        tabIndex={0}
        aria-selected={undefined}
        expanded={onOpen ? undefined : open}
        icon={icon}
        label={title}
        description={meta}
        trailing={state}
        actions={action}
        menu={menu}
        onClick={toggle}
      />
      {summary && <div className="tr-box-summary">{summary}</div>}
      {open && children}
    </div>
  );
}
