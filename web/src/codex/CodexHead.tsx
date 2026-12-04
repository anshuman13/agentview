import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { areaVar } from '../../../shared/area';
import { IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { HeadLayer, HeadSearch, useHeadSearch } from './HeadSearch';
import { LISTS } from './nav';
import { FILTER_LABEL, headQuery, showHeadSearch, useView } from './view';

type Props = { title: string; area?: string; greeting?: boolean; onMenu: () => void; search?: ReactNode; action?: ReactNode; menu?: ReactNode };

// The page body starts at the header's bottom edge, measured from the page's top.
const below = (el: HTMLElement | null) => (el?.parentElement ? el.getBoundingClientRect().bottom - el.parentElement.getBoundingClientRect().top : 0);

export function CodexHead({ title, area, greeting, onMenu, search, action, menu }: Props) {
  const { filter, list } = useView();
  const hue = area ? areaVar(area) : null;
  const icon = hue && LISTS.find((l) => l.id === area)?.icon;
  const [state, send] = useHeadSearch();
  const head = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const searchable = !search && list !== 'search';
  const hs = { state, send, field, layer };
  const asked = headQuery.use();
  useEffect(() => (searchable ? showHeadSearch() : undefined), [searchable]);
  useEffect(() => {
    if (!asked || !searchable) return;
    headQuery.set(null);
    if (asked.query) send({ type: 'type', query: asked.query });
    field.current?.focus();
  }, [asked, searchable]);
  return (
    <>
      <header className="codex-head" ref={head}>
        <IconButton icon="menu" label="Lists" className="as-menu" onClick={onMenu} />
        {icon && <span className="tint codex-tile" style={{ '--h': hue } as CSSProperties} aria-hidden><Icon name={icon} /></span>}
        <span role="heading" aria-level={1} className={greeting ? 'as-greeting' : undefined}>{greeting && !icon && <Icon name="sparkle" />}{title}</span>
        {filter !== 'all' && <span className="muted">{FILTER_LABEL[filter]}</span>}
        <div className="codex-head-end">{searchable && <HeadSearch {...hs} />}{search}{action}{menu}</div>
      </header>
      {searchable && state.open && <HeadLayer {...hs} top={below(head.current)} />}
    </>
  );
}
