import type { ReactNode } from 'react';
import { Badge, type BadgeSpec, Button, IconButton, ListRow } from '../../ui';

// One overview row: the whole row opens the thing, the badge sits in the trailing slot (null keeps the slot empty, so rows line up), and one action plus the More menu take its place on hover or focus.
// A second click of a double tap on the button or action is ignored.
export function CardRow({
  title,
  meta,
  leading,
  badge,
  onOpen,
  button,
  action,
  menu,
}: {
  title: ReactNode;
  meta?: ReactNode;
  leading?: ReactNode;
  badge?: BadgeSpec | null;
  onOpen: () => void;
  button?: { label: string; run: () => void };
  action?: { icon: string; label: string; run: () => void; disabled?: boolean };
  menu?: ReactNode;
}) {
  const actions = (button || action) && (
    <>
      {button && (
        <Button
          variant="ghost"
          small
          onClick={(e) => {
            if (e.detail < 2) button.run();
          }}
        >
          {button.label}
        </Button>
      )}
      {action && (
        <IconButton
          icon={action.icon}
          label={action.label}
          disabled={action.disabled}
          onClick={(e) => {
            if (e.detail < 2) action.run();
          }}
        />
      )}
    </>
  );
  return (
    <div className="ov-ask">
      <ListRow
        size="nav"
        icon={leading}
        label={title}
        description={meta}
        trailing={badge === undefined ? undefined : badge && <Badge {...badge} />}
        actions={actions || undefined}
        onClick={onOpen}
        menu={menu}
        tabIndex={0}
      />
    </div>
  );
}
