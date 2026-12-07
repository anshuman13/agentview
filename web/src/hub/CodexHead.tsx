import { useEffect, useRef, type ReactNode } from 'react';
import { PageHeader } from '../ui';
import { HeadLayer, HeadSearch, useHeadSearch } from './HeadSearch';
import { FILTER_LABEL, headQuery, showHeadSearch, useView } from './view';
import { ShowMenu } from './nav';

type Props = { title: string; search?: ReactNode; action?: ReactNode; menu?: ReactNode };

// The page body starts at the header's bottom edge, measured from the page's top.
const below = (el: HTMLElement | null) =>
  el?.parentElement ? el.getBoundingClientRect().bottom - el.parentElement.getBoundingClientRect().top : 0;

export function CodexHead({ title, search, action, menu }: Props) {
  const { filter, list } = useView();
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
      <PageHeader
        className="codex-bar"
        ref={head}
        title={title}
        search={
          <>
            {searchable && <HeadSearch {...hs} />}
            {search}
          </>
        }
        actions={
          <>
            {action}
            {menu ?? <ShowMenu />}
          </>
        }
      >
        {filter !== 'all' && <span className="muted">{FILTER_LABEL[filter]}</span>}
      </PageHeader>
      {searchable && state.open && <HeadLayer {...hs} top={below(head.current)} />}
    </>
  );
}
