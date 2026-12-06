import { useState, type ComponentPropsWithoutRef, type ReactNode, type Ref } from 'react';
import { IconButton } from './Button';
import { MenuItem, MoreMenu } from './overlays/Menu';
import { cx } from './util';

// A sidebar pane or page: the header outside the one scroll area, `--pane-inset` for the parts inside, and a size
// container so the pane responds to its own width.
export function Pane({
  header,
  bodyRef,
  className,
  children,
  ...rest
}: {
  header?: ReactNode;
  bodyRef?: Ref<HTMLDivElement>;
} & ComponentPropsWithoutRef<'div'>) {
  return (
    <div className={cx('pane', className)} {...rest}>
      {header}
      <div className="pane-body" ref={bodyRef}>
        {children}
      </div>
    </div>
  );
}

// A string title keeps its first word; the rest cuts with an ellipsis.
const titleText = (title: ReactNode) => {
  if (typeof title !== 'string') return title;
  const [first, ...rest] = title.split(' ');
  return (
    <>
      <span>{first}</span>
      {rest.length > 0 && <span className="ph-rest">{` ${rest.join(' ')}`}</span>}
    </>
  );
};

// Title, then search and actions on one 35px line that never wraps; the search shrinks first, then the title cuts.
export function PageHeader({
  title,
  lead,
  search,
  actions,
  className,
  children,
  ref,
}: {
  title?: ReactNode;
  lead?: ReactNode;
  search?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
  ref?: Ref<HTMLElement>;
}) {
  return (
    <header className={cx('ph', className)} ref={ref}>
      {lead}
      {title != null && (
        <span role="heading" aria-level={1} className="ph-title">
          {titleText(title)}
        </span>
      )}
      {children}
      {(search != null || actions != null) && (
        <div className="ph-end">
          {search}
          {actions}
        </div>
      )}
    </header>
  );
}

export type ToolbarAction = { icon: string; label: string; onClick: () => void; disabled?: boolean };

// At most 3 icon actions shown; the rest go in a More menu.
export function Toolbar({
  actions,
  label,
  className,
}: {
  actions: ToolbarAction[];
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const shown = actions.slice(0, 3);
  const more = actions.slice(shown.length);
  return (
    <div role="toolbar" aria-label={label} className={cx('tb', className)}>
      {shown.map((a) => (
        <IconButton key={a.label} toolbar icon={a.icon} label={a.label} disabled={a.disabled} onClick={a.onClick} />
      ))}
      {more.length > 0 && (
        <MoreMenu open={open} setOpen={setOpen}>
          {more.map((a) => (
            <MenuItem
              key={a.label}
              icon={a.icon}
              disabled={a.disabled}
              onClick={() => {
                setOpen(false);
                a.onClick();
              }}
            >
              {a.label}
            </MenuItem>
          ))}
        </MoreMenu>
      )}
    </div>
  );
}

// A settings or form line: label and one hint on the left, a value and the control on the right, on the pane inset.
export function FormRow({
  label,
  hint,
  value,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  value?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('fr', className)}>
      <span className="fr-text">
        <span className="fr-label">{label}</span>
        {hint != null && <span className="fr-hint">{hint}</span>}
      </span>
      {value != null && <span className="fr-value">{value}</span>}
      {children}
    </div>
  );
}
