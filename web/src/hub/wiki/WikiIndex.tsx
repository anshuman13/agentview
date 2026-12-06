import { useEffect, useMemo, useRef, useState } from 'react';
import { useAssistantStore, useCodex } from '../data';
import { ask, wikiAskText } from '../ask/data/ask';
import {
  archivedPages,
  live,
  needsReview,
  newPage,
  NO_STATS,
  proposedPageIds,
  searchWiki,
  statsByPage,
  wikiCardSearch,
  type Fact,
  type Page,
  type PageStats,
} from './data/wiki';
import { Icon } from '../../ui/Icon';
import {
  Dialog,
  Button,
  IconButton,
  EmptyState,
  ListRow,
  Menu,
  MenuItem,
  MenuSeparator,
  RowList,
  sectionCount,
  SectionHeader,
  TextField,
  TokenField,
  toast,
} from '../../ui';
import { ShowMore, useWindow } from '../../ui/hooks/useWindow';
import { setView, useFocusBack, useSpotBack, useView } from '../view';
import { AskBar } from './AskBar';
import { Feed } from './Feed';
import { Notes } from './Notes';
import { pageIcon } from './shared';
import { NeedsLook, ToReview } from './Review';
import { useScrolledHeader } from '../scrolledHeader';
import { CodexHead } from '../CodexHead';
import { MEMORY, shortDate } from './shared';
import { ago, Hl, plural } from '../../ui/util';
import { matchHits, parseQuery } from '../../../../shared/tasks/taskSearch';
import { pageTitle } from '../../../../shared/util';
import { ShowItem } from '../nav';

const SECTION_ORDER = ['Teams', 'Projects', 'People', 'Practices'];

function sections(pages: Page[]) {
  const rest = live(pages).filter((p) => p.section !== 'overview');
  const names = [...new Set(rest.map((p) => p.section || 'Pages'))].sort((a, b) => {
    const ia = SECTION_ORDER.indexOf(a),
      ib = SECTION_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
  return names.map((name) => ({
    name,
    pages: rest.filter((p) => (p.section || 'Pages') === name).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)),
  }));
}

export function Overview({ page }: { page: Page }) {
  return (
    <ListRow
      size="nav"
      icon="organization"
      label={pageTitle(page)}
      description={page.summary}
      onClick={() => setView({ open: page.id, anchor: null })}
    />
  );
}

function PageRow({ page, proposed }: { page: Page; proposed: Set<string | null> }) {
  const store = useAssistantStore();
  const open = () => setView({ open: page.id, anchor: null });
  const archive = () => {
    void store.editRow('pages', page, { state: 'retired' });
    toast(`Archived ${pageTitle(page)}`, { undo: () => void store.editRow('pages', page, { state: null }) });
  };
  return (
    <ListRow
      size="nav"
      icon={pageIcon(page)}
      label={pageTitle(page)}
      onClick={open}
      trailing={needsReview(page, proposed) ? <span className="wk-flag">Needs review</span> : undefined}
      menu={
        <>
          <MenuItem icon="file" onClick={open}>
            Open
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon="archive" danger onClick={archive}>
            Archive
          </MenuItem>
        </>
      }
    />
  );
}

function Archived({ pages }: { pages: Page[] }) {
  const store = useAssistantStore();
  const restore = (p: Page) => {
    void store.editRow('pages', p, { state: null });
    toast(`Restored ${pageTitle(p)}`, { undo: () => void store.editRow('pages', p, { state: 'retired' }) });
  };
  return (
    <RowList label="Archived pages" className="wk-rows">
      {pages.map((p) => (
        <ListRow
          key={p.profile + p.id}
          size="nav"
          icon={pageIcon(p)}
          label={pageTitle(p)}
          description={`${p.section || 'Pages'} · Archived ${ago(p.updated_at)}`}
          actions={
            <Button small variant="ghost" onClick={() => restore(p)}>
              Restore
            </Button>
          }
        />
      ))}
    </RowList>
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
    <div className="wk-new">
      <TextField
        autoFocus
        enterKeyHint="done"
        value={title}
        placeholder="Page title"
        aria-label="Page title"
        onChange={(e) => setTitle(e.target.value)}
        onBlur={create}
        onKeyDown={(e) => {
          if (e.key === 'Enter') create();
          if (e.key === 'Escape') onDone();
        }}
      />
    </div>
  );
}

function Results({
  pages,
  facts,
  stats,
  query,
}: {
  pages: Page[];
  facts: Fact[];
  stats: Map<string | null, PageStats>;
  query: string;
}) {
  const r = useMemo(() => searchWiki(pages, facts, query), [pages, facts, query]);
  const [n, more] = useWindow(query);
  const title = new Map(pages.map((p) => [p.id, pageTitle(p)]));
  const plain = parseQuery(query).words.join(' ');
  if (!r.pages.length && !r.claims.length) {
    return (
      <EmptyState
        look="line"
        title={`Nothing in the wiki matches “${query}”`}
        action={
          <Button small onClick={() => ask(wikiAskText(query.trim(), pages, facts), 'work')}>
            Ask the wiki
          </Button>
        }
      />
    );
  }
  return (
    <>
      {r.pages.length > 0 && (
        <section>
          <SectionHeader label="Pages" count={sectionCount(r.pages.length)} />
          <RowList label="Pages" className="wk-rows">
            {r.pages.map((p) => {
              const m = wikiCardSearch(p, query);
              const st = stats.get(p.id) ?? NO_STATS;
              return (
                <ListRow
                  key={p.profile + p.id}
                  size="nav"
                  icon={pageIcon(p)}
                  tip={pageTitle(p)}
                  label={<Hl text={pageTitle(p)} hits={m.titleHits} />}
                  description={<Hl text={m.summary} hits={m.summaryHits} />}
                  trailing={
                    <>
                      {st.contested > 0 && (
                        <span className="wk-flag">
                          <Icon name="warning" small /> {st.contested}
                        </span>
                      )}
                      {plural(st.claims, 'claim')}
                    </>
                  }
                  onClick={() => setView({ open: p.id, anchor: null })}
                />
              );
            })}
          </RowList>
        </section>
      )}
      {r.claims.length > 0 && (
        <section>
          <SectionHeader label="Claims" count={sectionCount(r.claims.length)} />
          <RowList label="Claims" className="wk-rows">
            {r.claims.slice(0, n).map((f) => (
              <ListRow
                key={f.profile + f.id}
                size="nav"
                tip={f.text ?? ''}
                label={<Hl text={f.text ?? ''} hits={matchHits(f.text, plain)} />}
                description={f.page_id ? title.get(f.page_id) : 'Memory'}
                onClick={() => setView({ open: f.page_id ?? MEMORY, anchor: f.id })}
              />
            ))}
          </RowList>
          <ShowMore shown={n} total={r.claims.length} onMore={more} />
        </section>
      )}
    </>
  );
}

export function WikiIndex({ onMenu }: { onMenu: () => void }) {
  const pull = { ref: useRef<HTMLDivElement>(null) };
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
  useEffect(() => {
    if (sheet === 'Archived pages' && !archived.length) setSheet(null);
  }, [sheet, archived.length]);
  const stats = useMemo(() => statsByPage(facts), [facts]);
  const proposed = useMemo(() => proposedPageIds(facts), [facts]);
  const sort = Math.max(0, ...(groups.find((g) => g.name === 'Pages')?.pages ?? []).map((p) => p.sort ?? 0)) + 1;
  const choose = (s: NonNullable<typeof sheet>) => () => {
    setMenu(false);
    setSheet(s);
  };
  const newPageButton = (
    <Button small onClick={() => setAdding(true)}>
      New page
    </Button>
  );
  return (
    <div className="wk">
      <CodexHead
        title="Library"
        onMenu={onMenu}
        search={
          <TokenField
            className="hs-field wk-search"
            tokens={[]}
            onRemove={() => {}}
            enterKeyHint="search"
            value={query}
            placeholder="Search"
            aria-label="Search the wiki"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            end={query && <IconButton icon="close" label="Clear" onClick={() => setQuery('')} />}
          />
        }
        action={<IconButton ref={add} icon="add" label="New page" disabled={adding} onClick={() => setAdding(true)} />}
        menu={
          <>
            <IconButton
              ref={more}
              icon="kebab-horizontal"
              label="More"
              aria-haspopup="menu"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            />
            {menu && (
              <Menu trigger={more} onClose={() => setMenu(false)}>
                <MenuItem icon="history" onClick={choose('Feed')}>
                  Feed
                </MenuItem>
                <MenuItem icon="note" onClick={choose('Notes')}>
                  Notes
                </MenuItem>
                <MenuItem icon="sparkle" onClick={choose('Ask')}>
                  Ask
                </MenuItem>
                {archived.length > 0 && (
                  <MenuItem icon="archive" onClick={choose('Archived pages')}>
                    Archived pages
                  </MenuItem>
                )}
                <ShowItem onPick={() => setMenu(false)} />
              </Menu>
            )}
          </>
        }
      />
      <div className="wk-scroll" ref={pull.ref}>
        <div className="wk-index">
          <div className="wk-main">
            {adding && <NewPageField sort={sort} onDone={() => setAdding(false)} />}
            {query.trim() ? (
              <>
                <Results pages={pages} facts={facts} stats={stats} query={query} />
                <Notes query={query} />
              </>
            ) : (
              <>
                <RowList label="Library" className="wk-rows">
                  <ToReview facts={facts} />
                  {overview && <Overview page={overview} />}
                  <ListRow
                    size="nav"
                    icon="database"
                    label="Memory"
                    description={plural(stats.get(null)?.claims ?? 0, 'claim')}
                    onClick={() => setView({ open: MEMORY, anchor: null })}
                  />
                </RowList>
                {groups.length
                  ? groups.map((s) => (
                      <section key={s.name}>
                        <SectionHeader label={s.name} count={s.pages.length} />
                        <RowList label={s.name} className="wk-rows">
                          {s.pages.map((p) => (
                            <PageRow key={p.profile + p.id} page={p} proposed={proposed} />
                          ))}
                        </RowList>
                      </section>
                    ))
                  : !adding && <EmptyState look="line" title="No pages yet" action={newPageButton} />}
                <NeedsLook />
              </>
            )}
          </div>
        </div>
      </div>
      {sheet && (
        <Dialog bare title={sheet} onClose={() => setSheet(null)}>
          {sheet === 'Feed' && <Feed pages={pages} facts={facts} />}
          {sheet === 'Notes' && <Notes query="" />}
          {sheet === 'Ask' && (
            <AskBar
              placeholder="Ask the wiki"
              onAsk={(q) => {
                const ok = ask(wikiAskText(q, pages, facts), 'work');
                if (ok) setSheet(null);
                return ok;
              }}
            />
          )}
          {sheet === 'Archived pages' && <Archived pages={archived} />}
        </Dialog>
      )}
    </div>
  );
}
