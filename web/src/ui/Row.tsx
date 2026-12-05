import { useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { IconButton } from './Button';
import { Menu } from './Menu';
import { cx } from './util';


export function Row({ leading, title, meta, below, state, trailing, menu, lines = 2, href, plain, action, className, ...rest }: Omit<ComponentPropsWithoutRef<'button'>, 'title' | 'children'> & {
  leading?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  below?: ReactNode;
  state?: ReactNode;
  trailing?: ReactNode;
  lines?: 1 | 2;
} & ({ href?: undefined; plain?: boolean; action?: ReactNode; menu?: ReactNode } | { href?: string; plain?: boolean; action?: ReactNode; menu?: never })) {
  const [open, setOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const cls = cx('ui-row', !!leading && 'has-lead', className);
  const body = (
    <>
      {leading && <span className="ui-row-lead">{leading}</span>}
      <span className="ui-row-body">
        <span className={cx('ui-row-title', lines === 2 && 'two')} title={typeof title === 'string' ? title : undefined}>{title}</span>
        {meta && <span className="ui-row-meta" title={typeof meta === 'string' ? meta : undefined}>{meta}</span>}
        {below && <span className="ui-row-below">{below}</span>}
      </span>
      {state !== undefined && <span className="ui-row-state">{state}</span>}
      {trailing && <span className="ui-row-trail">{trailing}</span>}
    </>
  );
  if (href && !plain) {
    const link = <a className={cls} href={href} target="_blank" rel="noreferrer" onMouseDown={rest.onMouseDown as React.MouseEventHandler<HTMLAnchorElement> | undefined}>{body}</a>;
    return action ? <div className="ui-row-wrap">{link}{action}</div> : link;
  }
  const button = plain
    ? <div className={cls} {...(rest as ComponentPropsWithoutRef<'div'>)}>{body}</div>
    : <button type="button" className={cls} {...rest}>{body}</button>;
  const kebab = menu && (
    <>
      <IconButton ref={more} icon="kebab-vertical" label="More" size="sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && <div className="ui-row-menu" onClick={() => setOpen(false)}><Menu trigger={more} onClose={() => setOpen(false)}>{menu}</Menu></div>}
    </>
  );
  return action || kebab ? <div className="ui-row-wrap">{button}{action}{kebab}</div> : button;
}
