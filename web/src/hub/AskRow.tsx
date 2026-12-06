import type { ComponentProps, ReactNode } from 'react';
import { ListRow } from '../ui';

type Props = Omit<
  ComponentProps<typeof ListRow>,
  'size' | 'label' | 'description' | 'icon' | 'trailing' | 'title' | 'children'
> & {
  title: ReactNode;
  meta?: ReactNode;
  leading?: ReactNode;
  state?: ReactNode;
  trailing?: ReactNode;
  below?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
};

// A 28px ListRow with actions over its right end on hover or focus, and optional content under it (a draft, an answer field).
export function AskRow({
  actions,
  children,
  title,
  meta,
  leading,
  state,
  trailing,
  below,
  menu,
  onClick,
  ...rest
}: Props) {
  const end =
    state !== undefined || trailing ? (
      <>
        {state}
        {trailing}
      </>
    ) : undefined;
  return (
    <div className="ov-ask">
      <ListRow
        {...rest}
        size="nav"
        tabIndex={onClick ? 0 : -1}
        icon={leading ?? undefined}
        label={title}
        description={
          below ? (
            <>
              {meta}
              {meta && ' · '}
              {below}
            </>
          ) : (
            meta
          )
        }
        trailing={end}
        menu={menu}
        onClick={onClick}
      />
      {actions && <span className="ov-ask-actions">{actions}</span>}
      {children}
    </div>
  );
}
