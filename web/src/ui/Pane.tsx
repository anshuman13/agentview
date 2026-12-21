import { useState, type ComponentPropsWithoutRef, type ReactNode, type Ref } from 'react';
import { IconButton, Pressable } from './Button';
import { Icon } from './Icon';
import { MenuItem, MoreMenu } from './overlays/Menu';
import { cx } from './util';

export function Pane({
  header,
  footer,
  bodyRef,
  className,
  children,
  ...rest
}: {
  header?: ReactNode;
  footer?: ReactNode;
  bodyRef?: Ref<HTMLDivElement>;
} & ComponentPropsWithoutRef<'div'>) {
  return (
    <div className={cx('pane', className)} {...rest}>
      {header}
      <div className="pane-body" ref={bodyRef}>
        {children}
      </div>
      {footer != null && <footer className="pane-foot">{footer}</footer>}
    </div>
  );
}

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
          {title}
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

export function SettingsRow({
  label,
  hint,
  value,
  onClick,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  value?: ReactNode;
  onClick?: () => void;
  children?: ReactNode;
  className?: string;
}) {
  const text = (
    <span className="sr-text">
      <span className="sr-label">{label}</span>
      {hint != null && <span className="sr-hint">{hint}</span>}
    </span>
  );
  if (onClick)
    return (
      <Pressable className={cx('sr', 'sr-nav', className)} onClick={onClick}>
        {text}
        {value != null && <span className="sr-value">{value}</span>}
        <Icon name="chevron-right" small />
      </Pressable>
    );
  return (
    <div className={cx('sr', className)}>
      {text}
      {value != null && <span className="sr-value">{value}</span>}
      {children}
    </div>
  );
}
