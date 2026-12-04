import { useEffect, useMemo, useState } from 'react';
import { useAssistantStore, useCodex } from '../data';
import { ask, wikiAskText } from '../data/ask/ask';
import { archivedPages, live, needsReview, newPage, NO_STATS, proposedPageIds, searchWiki, statsByPage, wikiCardSearch, type Fact, type Page, type PageStats } from '../data/wiki/wiki';
import { Icon } from '../../ui/Icon';
import { IconButton, Button } from '../../ui/Button';
import { Row } from '../../ui/Row';
import { EmptyState } from '../../ui/Panel';
import { Menu, MenuItem, MenuSeparator } from '../../ui/Menu';
import { Section, sectionCount } from '../../ui/Section';
import { ShowMore, useWindow } from '../../ui/useWindow';
import { CardRow } from '../overview/CardRow';
import { setView, showSnack, useFocusBack, useSpotBack, useView } from '../view';
import { AskBar } from './AskBar';
import { Feed } from './Feed';
import { Notes } from './Notes';
import { PageTile } from './PageTile';
import { NeedsLook, ToReview } from './Review';
import { usePullSync } from '../gestures/pullSync';
import { useScrolledHeader } from '../gestures/usePullRefresh';
import { CodexHead } from '../CodexHead';
import { MEMORY, shortDate } from './shared';
import { ago, Hl, plural } from '../../ui/util';
import { matchHits, parseQuery } from '../../../../shared/taskSearch';
import { pageTitle } from '../../../../shared/util';
import { Sheet } from '../../ui/Sheet';

const SECTION_ORDER = ['Teams', 'Projects', 'People', 'Practices'];

function sections(pages: Page[]) {
  const rest = live(pages).filter((p) => p.section !== 'overview');
  const names = [...new Set(rest.map((p) => p.section || 'Pages'))].sort((a, b) => {
    const ia = SECTION_ORDER.indexOf(a), ib = SECTION_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
  return names.map((name) => ({ name, pages: rest.filter((p) => (p.section || 'Pages') === name).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)) }));
}

export function Overview({ page }: { page: Page }) {
  return (
    <button className="wk-overview" onClick={() => setView({ open: page.id, anchor: null })}>
      <span className="wk-overview-mark"><Icon name="organization" /></span>
      <span className="wk-overview-body">
        <span className="wk-overview-title">{pageTitle(page)}</span>
        <span className="wk-overview-summary">{page.summary}</span>
      </span>
      <Icon name="chevron-right" />
    </button>
  );
}

function PageCard({ page, stats, query }: { page: Page; stats: Map<string | null, PageStats>; query: string }) {
  const st = stats.get(page.id) ?? NO_STATS;
  const m = wikiCardSearch(page, query);
  return (
    <button className="wk-card" onClick={() => setView({ open: page.id, anchor: null })}>
      <PageTile page={page} />
      <span className="wk-card-title"><Hl text={pageTitle(page)} hits={m.titleHits} /></span>
      <span className="wk-card-summary"><Hl text={m.summary} hits={m.summaryHits} /></span>
      <span className="wk-card-foot">
        <span>{shortDate(Math.max(page.updated_at, st.updated))}</span>
        <span className="spacer" />
        {st.contested > 0 && <span className="wk-flag" title={`${st.contested} contested`}><Icon name="warning" small /> {st.contested}</span>}
        <span title="Claims">{plural(st.claims, 'claim')}</span>
      </span>
    </button>
  );
}

function PageRow({ page, proposed }: { page: Page; proposed: Set<string | null> }) {
  const store = useAssistantStore();
  const open = () => setView({ open: page.id, anchor: null });
  const archive = () => {
    void store.editRow('pages', page, { state: 'retired' });
    showSnack(`Archived ${pageTitle(page)}`, () => void store.editRow('pages', page, { state: null }));
  };
  return (
    <CardRow
      leading={<PageTile page={page} />}
      title={pageTitle(page)}
      badge={needsReview(page, proposed) ? { status: 'waiting', label: 'Needs review' } : null}
      onOpen={open}
      menu={(
        <>
          <MenuItem icon="file" onClick={open}>Open</MenuItem>
          <MenuSeparator />
          <MenuItem icon="archive" danger onClick={archive}>Archive</MenuItem>
        </>
      )}
    />
  );
}

function Archived({ pages }: { pages: Page[] }) {
  const store = useAssistantStore();
  const restore = (p: Page) => {
    void store.editRow('pages', p, { state: null });
    showSnack(`Restored ${pageTitle(p)}`, () => void store.editRow('pages', p, { state: 'retired' }));
  };
  return (
    <div className="ui-group">
      {pages.map((p) => (
        <Row key={p.profile + p.id} plain leading={<PageTile page={p} />} title={pageTitle(p)} meta={`${p.section || 'Pages'} · Archived ${ago(p.updated_at)}`}
          trailing={<Button variant="plain" size="sm" onClick={() => restore(p)}>Restore</Button>} />
      ))}
    </div>
  );
}

function NewPageField({ sort, onDone }: { sort: number; onDone: () => void }) {
  const store = useAssistantStore();
  const { filter } = useView();
  const [title, setTitle] = useState('');
  const create = () => {
    const t = title.trim();
    onDone();
    if (!t) return;
    const page = newPage(t, 'Pages', sort, filter === 'all' ? 'work' : filter);
    void store.editRow('pages', page, {});
    setView({ open: page.id, anchor: null });
  };
  return (
    <div className="wk-card wk-new editing">
      <input autoFocus enterKeyHint="done" value={title} placeholder="Page title" aria-label="Page title" onChange={(e) => setTitle(e.target.value)} onBlur={create}
        onKeyDown={(e) => { if (e.key === 'Enter') create(); if (e.key === 'Escape') onDone(); }} />
    </div>
  );
}

function Results({ pages, facts, stats, query }: { pages: Page[]; facts: Fact[]; stats: Map<string | null, PageStats>; query: string }) {
  const r = useMemo(() => searchWiki(pages, facts, query), [pages, facts, query]);
  const [n, more] = useWindow(query);
  const title = new Map(pages.map((p) => [p.id, pageTitle(p)]));
  const plain = parseQuery(query).words.join(' ');
  if (!r.pages.length && !r.claims.length) {
    return <EmptyState size="sm" icon="search" title={`Nothing in the wiki matches “${query}”`} hint="Ask sends it to a new chat with every claim"
      action={<Button size="sm" onClick={() => ask(wikiAskText(query.trim(), pages, facts), 'work')}>Ask the wiki</Button>} />;
  }
  return (
    <>
      {r.pages.length > 0 && (
        <section>
          <Section label="Pages" count={sectionCount(r.pages.length)} />
          <div className="wk-cards">{r.pages.map((p) => <PageCard key={p.profile + p.id} page={p} stats={stats} query={query} />)}</div>
        </section>
      )}
      {r.claims.length > 0 && (
        <section>
          <Section label="Claims" count={sectionCount(r.claims.length)} />
          <div className="ui-group">
            {r.claims.slice(0, n).map((f) => (
              <Row key={f.profile + f.id} lines={2} title={<Hl text={f.text ?? ''} hits={matchHits(f.text, plain)} />} meta={f.page_id ? title.get(f.page_id) : 'Memory'} onClick={() => setView({ open: f.page_id ?? MEMORY, anchor: f.id })} />
            ))}
          </div>
          <ShowMore shown={n} total={r.claims.length} onMore={more} />
        </section>
      )}
    </>
  );
}

export function WikiIndex({ onMenu }: { onMenu: () => void }) {
  const pull = usePullSync();
  useScrolledHeader(pull.ref, true);
  useSpotBack(pull.ref, 'wiki');
  const { pages, facts } = useCodex();
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState<'Feed' | 'Notes' | 'Ask' | 'Archived pages' | null>(null);
  const add = useFocusBack<HTMLButtonElement>(adding);
  const more = useFocusBack<HTMLButtonElement>(sheet !== null);
  const overview = useMemo(() => live(pages).find((p) => p.section === 'overview'), [pages]);
  const groups = useMemo(() => sections(pages), [pages]);
  const archived = useMemo(() => archivedPages(pages), [pages]);
  useEffect(() => { if (sheet === 'Archived pages' && !archived.length) setSheet(null); }, [sheet, archived.length]);
  const stats = useMemo(() => statsByPage(facts), [facts]);
  const proposed = useMemo(() => proposedPageIds(facts), [facts]);
  const sort = Math.max(0, ...(groups.find((g) => g.name === 'Pages')?.pages ?? []).map((p) => p.sort ?? 0)) + 1;
  const choose = (s: NonNullable<typeof sheet>) => () => { setMenu(false); setSheet(s); };
  const newPageButton = <Button size="sm" variant="tinted" onClick={() => setAdding(true)}>New page</Button>;
  return (
    <div className="wk">
      <CodexHead title="Wiki" area="wiki" onMenu={onMenu}
        search={(
          <label className="wk-search">
            <Icon name="search" small />
            <input enterKeyHint="search" value={query} placeholder="Search" aria-label="Search the wiki" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} />
            {query && <IconButton icon="close" small label="Clear" onClick={() => setQuery('')} />}
          </label>
        )}
        action={<IconButton ref={add} size="sm" icon="add" label="New page" disabled={adding} onClick={() => setAdding(true)} />}
        menu={(
          <>
            <IconButton ref={more} size="sm" icon="kebab-horizontal" label="More" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)} />
            {menu && (
              <Menu trigger={more} onClose={() => setMenu(false)}>
                <MenuItem icon="history" onClick={choose('Feed')}>Feed</MenuItem>
                <MenuItem icon="note" onClick={choose('Notes')}>Notes</MenuItem>
                <MenuItem icon="sparkle" onClick={choose('Ask')}>Ask</MenuItem>
                {archived.length > 0 && <MenuItem icon="archive" onClick={choose('Archived pages')}>Archived pages</MenuItem>}
              </Menu>
            )}
          </>
        )} />
      {pull.indicator}
      <div className="wk-scroll" ref={pull.ref}>
        <div className="wk-index">
          <div className="wk-main">
            {adding && <NewPageField sort={sort} onDone={() => setAdding(false)} />}
            {query.trim() ? <><Results pages={pages} facts={facts} stats={stats} query={query} /><Notes query={query} /></> : (
              <>
                <ToReview facts={facts} />
                {overview && <Overview page={overview} />}
                <div className="ui-group">
                  <Row title="Memory" meta={plural(stats.get(null)?.claims ?? 0, 'claim')} trailing={<Icon name="chevron-right" small />} onClick={() => setView({ open: MEMORY, anchor: null })} />
                </div>
                {groups.length ? groups.map((s) => (
                  <section key={s.name}>
                    <Section label={s.name} count={s.pages.length} />
                    <div className="as-group ov-queue-group">
                      {s.pages.map((p) => <PageRow key={p.profile + p.id} page={p} proposed={proposed} />)}
                    </div>
                  </section>
                )) : !adding && <EmptyState size="sm" icon="book" area="wiki" title="No pages yet" action={newPageButton} />}
                <NeedsLook />
              </>
            )}
          </div>
        </div>
      </div>
      {sheet && (
        <Sheet label={sheet} onClose={() => setSheet(null)}>
          {sheet === 'Feed' && <Feed pages={pages} facts={facts} />}
          {sheet === 'Notes' && <Notes query="" />}
          {sheet === 'Ask' && <AskBar placeholder="Ask the wiki" onAsk={(q) => { const ok = ask(wikiAskText(q, pages, facts), 'work'); if (ok) setSheet(null); return ok; }} />}
          {sheet === 'Archived pages' && <Archived pages={archived} />}
        </Sheet>
      )}
    </div>
  );
}
