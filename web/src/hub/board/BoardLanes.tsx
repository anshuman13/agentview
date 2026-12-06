import { useState } from 'react';
import { lanes, repoName, type Column } from '../../../../shared/board/board';
import { SectionHeader } from '../../ui';
import { tokensMeta } from './BoardCard';
import { AddField, CardStack, ColumnHead, type BoardCtx } from './BoardColumn';
import type { Card } from './boardData';

export const LANE_SEP = '|';

// Rows by repo: the column headers stay at the top, then one folding lane per repo (newest change first, No repo
// last) with the same columns. A drop in another lane moves the card to that repo; limits count whole columns.
export function BoardLanes({ columns, shown, x }: { columns: Record<Column, Card[]>; shown: Column[]; x: BoardCtx }) {
  const [closed, setClosed] = useState<string[]>([]);
  const all = shown.flatMap((c) => columns[c]);
  return (
    <div className="bd-lanes">
      <div className="bd-heads">
        {shown.map((col) => (
          <div key={col} className="bd-head-col">
            <ColumnHead col={col} cards={columns[col]} x={x} />
            {x.adding === col && <AddField onAdd={(t) => x.add(col, t)} onClose={() => x.setAdding(null)} />}
          </div>
        ))}
      </div>
      {lanes(all).map((repo) => {
        const key = repo ?? '';
        const mine = all.filter((c) => (c.repo ?? null) === repo);
        const open = !closed.includes(key);
        return (
          <section key={key} className="bd-lane" aria-label={repo ? repoName(repo) : 'No repo'}>
            <SectionHeader
              className="bd-lane-sh"
              label={repo ? repoName(repo) : 'No repo'}
              count={mine.length}
              meta={x.fields.includes('tokens') ? (tokensMeta(mine, x.info) ?? undefined) : undefined}
              open={open}
              onToggle={() => setClosed(open ? [...closed, key] : closed.filter((k) => k !== key))}
            />
            {open && (
              <div className="bd-lane-row">
                {shown.map((col) => (
                  <div key={col} className="bd-lane-col">
                    <CardStack
                      lane
                      col={col}
                      cards={columns[col].filter((c) => (c.repo ?? null) === repo)}
                      dropKey={col + LANE_SEP + key}
                      x={x}
                    />
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
