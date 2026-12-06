import { useMemo } from 'react';
import { contestOf, currentClaim, factTime, live, sourcesOf, type Fact, type Page } from '../data/wiki/wiki';
import { Badge, EmptyState, ListRow, RowList, SectionHeader, sectionCount } from '../../ui';
import { ago } from '../../ui/util';
import { setView } from '../view';
import { MEMORY, SOURCE_ICON } from './shared';
import { pageTitle } from '../../../../shared/util';

type FeedKind = 'added' | 'updated' | 'contested';

export function Feed({ pages, facts }: { pages: Page[]; facts: Fact[] }) {
  const entries = useMemo(() => {
    const replaced = new Set(facts.map((f) => f.superseded_by).filter(Boolean));
    return live(facts)
      .filter(currentClaim(facts))
      .map((f) => ({
        fact: f,
        kind: (f.contested ? 'contested' : replaced.has(f.id) ? 'updated' : 'added') as FeedKind,
        at: factTime(f),
      }))
      .sort((a, b) => b.at - a.at);
  }, [facts]);
  const title = new Map(pages.map((p) => [`${p.profile}:${p.id}`, pageTitle(p)]));
  const shown = entries.slice(0, 5);
  return (
    <aside className="wk-feed">
      <SectionHeader label="Recently updated" count={sectionCount(entries.length)} />
      {!shown.length && <EmptyState look="line" title="No claims yet" />}
      <RowList label="Recently updated" className="wk-rows">
        {shown.map(({ fact, kind, at }) => {
          const src = sourcesOf(fact)[0];
          const c = contestOf(fact);
          const page = fact.page_id ? title.get(`${fact.profile}:${fact.page_id}`) : 'Memory';
          return (
            <ListRow
              key={fact.profile + fact.id}
              size="nav"
              icon={src ? SOURCE_ICON[src.kind] : 'note'}
              label={fact.text ?? ''}
              description={
                <>
                  {page} · {kind === 'contested' && c ? <>by {c.by} · </> : src && <>{src.label} · </>}
                  {ago(at, ' ago')}
                </>
              }
              trailing={kind === 'contested' ? <Badge status="waiting" reason="Contested" /> : undefined}
              onClick={() => setView({ open: fact.page_id ?? MEMORY, anchor: fact.id })}
            />
          );
        })}
      </RowList>
    </aside>
  );
}
