import { useEffect, useState } from 'react';
import { setUi } from '../../app/store';
import { ListRow } from '../../ui';
import { FileIcon } from './FileIcon';
import type { SearchHit } from '../../../../shared/protocol';
import { searchFiles } from '../fileApi';
import { errText } from '../../../../shared/util';

type Found = { q: string; hits: SearchHit[]; more: boolean } | { q: string; error: string };

export const searching = (q: string) => q.trim().length >= 2;

// Hits for the Files pane's search box as path:line rows; a tap opens the file at the line.
export function FileSearch({ query }: { query: string }) {
  const [found, setFound] = useState<Found | null>(null);
  const q = query.trim();
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      searchFiles(q).then(
        (r) => live && setFound({ q, ...r }),
        (e) => live && setFound({ q, error: errText(e) }),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  if (!found || found.q !== q) return <div className="ex-hint">Searching…</div>;
  if ('error' in found) return <div className="ex-hint">{found.error}</div>;
  if (!found.hits.length) return <div className="ex-hint">No results</div>;
  return (
    <div className="ex-tree ex-hits" role="list" aria-label="Search results">
      {found.hits.map((h) => (
        <ListRow
          size="nav"
          key={`${h.path}:${h.line}`}
          role="listitem"
          icon={<FileIcon name={h.path.split('/').pop() ?? h.path} />}
          label={<span className="ex-hit-text">{h.text}</span>}
          description={`${h.path}:${h.line}`}
          onClick={() => setUi({ openFile: h.path, openLine: h.line, follow: false })}
          tabIndex={0}
        />
      ))}
      {found.more && <div className="ex-hint">First 200 results</div>}
    </div>
  );
}
