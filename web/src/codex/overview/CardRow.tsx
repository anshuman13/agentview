import type { ReactNode } from 'react';
import { Badge, type BadgeSpec, DlButton, DlIconButton, ListRow } from '../../ui';

// One overview row: the whole row opens the thing, the badge sits in the state slot (null keeps the slot empty, so rows line up), and one action plus the More menu sit after it.
// A second click of a double tap on the button or action is ignored.
export function CardRow({ title, meta, leading, badge, onOpen, button, action, menu }: {
  title: ReactNode;
  meta?: ReactNode;
  leading?: ReactNode;
  badge?: BadgeSpec | null;
  onOpen: () => void;
  button?: { label: string; run: () => void };
  action?: { icon: string; label: string; run: () => void; disabled?: boolean };
  menu?: ReactNode;
}) {
  return (
    <div className="ov-ask">
      <ListRow size="nav" icon={leading} label={title} description={meta} trailing={badge === undefined ? undefined : badge && <Badge {...badge} />} onClick={onOpen} menu={menu} tabIndex={0} />
      {(button || action) && (
        <span className="ov-ask-actions">
          {button && <DlButton small onClick={(e) => { if (e.detail < 2) button.run(); }}>{button.label}</DlButton>}
          {action && <DlIconButton icon={action.icon} label={action.label} disabled={action.disabled} onClick={(e) => { if (e.detail < 2) action.run(); }} />}
        </span>
      )}
    </div>
  );
}
