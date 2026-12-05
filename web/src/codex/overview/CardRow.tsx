import type { ReactNode } from 'react';
import { Badge, type BadgeSpec, DlButton, IconButton, Row } from '../../ui';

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
      <Row leading={leading} title={title} meta={meta} state={badge === undefined ? undefined : badge && <Badge {...badge} />} onClick={onOpen} menu={menu}
        action={(button || action) && (
          <>
            {button && <DlButton small onClick={(e) => { if (e.detail < 2) button.run(); }}>{button.label}</DlButton>}
            {action && <IconButton size="sm" icon={action.icon} label={action.label} disabled={action.disabled} onClick={(e) => { if (e.detail < 2) action.run(); }} />}
          </>
        )} />
    </div>
  );
}
