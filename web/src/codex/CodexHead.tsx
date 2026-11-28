import type { CSSProperties, ReactNode } from 'react';
import { areaVar } from '../../../shared/area';
import { IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { LISTS } from './nav';
import { FILTER_LABEL, useView } from './view';

type Props = { title: string; area?: string; greeting?: boolean; onMenu: () => void; search?: ReactNode; action?: ReactNode; menu?: ReactNode };

export function CodexHead({ title, area, greeting, onMenu, search, action, menu }: Props) {
  const { filter } = useView();
  const hue = area ? areaVar(area) : null;
  const icon = hue && LISTS.find((l) => l.id === area)?.icon;
  return (
    <header className="codex-head">
      <IconButton icon="menu" label="Lists" className="as-menu" onClick={onMenu} />
      {icon && <span className="tint codex-tile" style={{ '--h': hue } as CSSProperties} aria-hidden><Icon name={icon} /></span>}
      <span role="heading" aria-level={1} className={greeting ? 'as-greeting' : undefined}>{greeting && !icon && <Icon name="sparkle" />}{title}</span>
      {filter !== 'all' && <span className="muted">{FILTER_LABEL[filter]}</span>}
      <div className="codex-head-end">{search}{action}{menu}</div>
    </header>
  );
}
