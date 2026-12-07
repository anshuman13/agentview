import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useReturnFocus } from '../a11y';
import { Icon } from '../Icon';
import { cx } from '../util';

type Slot = ReactNode | ((close: () => void) => ReactNode);
const fill = (slot: Slot, close: () => void) => (typeof slot === 'function' ? slot(close) : slot);
const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// A modal on native <dialog>.showModal(): the top layer makes the page inert and traps focus; Esc and a press on the
// scrim close it after the exit motion, then onClose runs and focus returns to the opener. `modal={false}` renders it
// in the page flow (docs and previews). Opening focuses the dialog itself, or a control that took autoFocus, so no
// first control shows a focus ring. `actions` and `children` may take `close` to leave the same way.
// `bare` drops the title, detail and actions: the children fill the box, which takes `className`; the title becomes its label.
// `heading` on a bare dialog shows the title above the children, inset like a sheet's own rows.
export function Dialog({
  title,
  detail,
  icon,
  tone = 'neutral',
  size = 'md',
  alert,
  modal = true,
  bare,
  heading,
  actions,
  children,
  onClose,
  className,
}: {
  title: string;
  detail?: ReactNode;
  icon?: string;
  tone?: 'neutral' | 'warn';
  size?: 'sm' | 'md' | 'lg';
  alert?: boolean;
  modal?: boolean;
  bare?: boolean;
  heading?: boolean;
  actions?: Slot;
  children?: Slot;
  onClose: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [leaving, setLeaving] = useState(false);
  const id = useId();
  const done = useRef(onClose);
  done.current = onClose;
  const close = () => {
    if (leaving) return;
    if (!modal || reduced()) done.current();
    else setLeaving(true);
  };
  useReturnFocus(modal);
  useEffect(() => {
    const el = ref.current;
    if (!modal || !el || el.open) return;
    const kept = el.contains(document.activeElement) ? (document.activeElement as HTMLElement) : el;
    el.showModal?.();
    kept.focus({ preventScroll: true });
  }, [modal]);
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      open={modal ? undefined : true}
      role={alert ? 'alertdialog' : undefined}
      aria-modal={modal || undefined}
      aria-label={bare ? title : undefined}
      aria-labelledby={bare ? undefined : `${id}-title`}
      aria-describedby={detail ? `${id}-detail` : undefined}
      className={cx('ui-dialog-host', !modal && 'ui-dialog-static', leaving && 'leaving', !bare && className)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => e.target === e.currentTarget && close()}
      onAnimationEnd={(e) => leaving && e.target === e.currentTarget && done.current()}
    >
      {bare ? (
        <div className={cx('ui-dialog', 'ui-dialog-bare', className)}>
          {heading && <h2 className="ui-dialog-title ui-dialog-bare-title">{title}</h2>}
          {fill(children, close)}
        </div>
      ) : (
        <div className={cx('ui-dialog', `ui-dialog-${size}`, !icon && 'ui-dialog-plain')}>
          {icon && (
            <span className={cx('ui-dialog-icon', `ui-dialog-${tone}`)}>
              <Icon name={icon} />
            </span>
          )}
          <div className="ui-dialog-body">
            <h2 className="ui-dialog-title" id={`${id}-title`}>
              {title}
            </h2>
            {detail && (
              <div className="ui-dialog-detail" id={`${id}-detail`}>
                {detail}
              </div>
            )}
            {fill(children, close)}
          </div>
          {actions && <div className="ui-dialog-actions">{fill(actions, close)}</div>}
        </div>
      )}
    </dialog>
  );
}
