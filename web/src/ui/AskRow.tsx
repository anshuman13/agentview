import type { ComponentProps, ComponentPropsWithoutRef, ReactNode } from 'react';
import { ListRow } from './ListRow';
import type { Row } from './Row';

// A 28px ListRow with always-shown actions and optional content under it (a draft, an answer field).
export function AskRow({ actions, children, title, meta, leading, state, trailing, below, lines: _lines, menu, onClick, ...rest }: Omit<ComponentProps<typeof Row>, 'action' | 'href' | 'plain' | 'className'> & { actions?: ReactNode; children?: ReactNode }) {
  const end = state !== undefined || trailing ? <>{state}{trailing}</> : undefined;
  return (
    <div className="ov-ask">
      <ListRow
        {...(rest as ComponentPropsWithoutRef<'div'>)}
        size="nav"
        tabIndex={onClick ? 0 : -1}
        icon={leading ?? undefined}
        label={title}
        description={below ? <>{meta}{meta && ' · '}{below}</> : meta}
        trailing={end}
        menu={menu}
        onClick={onClick as unknown as ComponentProps<typeof ListRow>['onClick']}
      />
      {actions && <span className="ov-ask-actions">{actions}</span>}
      {children}
    </div>
  );
}
