import { useEffect, useState } from 'react';
import { useStore } from '../../app/store';
import { openPreview } from '../editor/tabs/tabStore';
import { Confirm, IconButton, ListRow, toast, type ConfirmRequest } from '../../ui';
import { FileIcon } from './FileIcon';
import type { SearchHit, SearchReply } from '../../../../shared/protocol';
import { fileRequest, FILES_CHANGED, searchFiles } from '../fileApi';
import { errText } from '../../../../shared/util';
import { replaceIn, searchRegex } from '../../../../shared/text/searchQuery';
import { bufferKey, getBuffer } from '../editor/buffers';
import { detectEol, withEol } from '../editor/eol';
import type { SearchInput } from './SearchForm';

type Found = (SearchReply & { key: string }) | { key: string; error: string };
type Group = { path: string; hits: SearchHit[]; count: number };

export const searching = (q: string) => q.trim().length >= 2;

const optionsOf = ({ caseSensitive, wholeWord, regex, include, exclude }: SearchInput) => ({
  caseSensitive,
  wholeWord,
  regex,
  include,
  exclude,
});

export function groupHits(hits: SearchHit[]): Group[] {
  const groups = new Map<string, Group>();
  for (const h of hits) {
    const g = groups.get(h.path) ?? { path: h.path, hits: [], count: 0 };
    g.hits.push(h);
    g.count += Math.max(1, h.ranges?.length ?? 0);
    groups.set(h.path, g);
  }
  return [...groups.values()];
}

function Marked({ text, ranges = [] }: { text: string; ranges?: [number, number][] }) {
  const parts = [];
  let at = 0;
  for (const [a, b] of ranges) {
    if (a > at) parts.push(text.slice(at, a));
    parts.push(
      <mark key={a} className="ex-hit-mark">
        {text.slice(a, b)}
      </mark>,
    );
    at = b;
  }
  parts.push(text.slice(at));
  return <span className="ex-hit-text">{parts}</span>;
}

// Writes each file once with every match replaced; files with unsaved editor text are left alone.
async function replaceInFiles(paths: string[], s: SearchInput, chat: string) {
  const re = searchRegex(s.q, s);
  if ('error' in re) throw new Error(re.error);
  let done = 0;
  const skipped: string[] = [];
  for (const path of paths) {
    if (getBuffer(bufferKey(chat, path))) {
      skipped.push(path);
      continue;
    }
    const d = (await (await fileRequest(path)).json()) as { content?: string; mtime?: number };
    const next = replaceIn(d.content ?? '', re, s.replace, s.regex);
    if (next === d.content) continue;
    const r = await fileRequest(path, { method: 'PUT', body: withEol(next, detectEol(d.content ?? '')) }, undefined, {
      mtime: d.mtime,
    });
    if (r.ok) done++;
    else skipped.push(path);
  }
  return { done, skipped };
}

// Results of the Files pane's search grouped by file with match counts; a tap opens the file at the line. With
// Replace shown, Replace All rewrites the listed files after a Confirm.
export function FileSearch({ input }: { input: SearchInput }) {
  const chat = useStore((s) => s.session.id);
  const [found, setFound] = useState<Found | null>(null);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const [run, setRun] = useState(0);
  const opts = optionsOf(input);
  const q = input.regex ? input.q : input.q.trim();
  const key = JSON.stringify([q, opts, run]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: key holds the query and options
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      searchFiles(q, opts).then(
        (r) => live && setFound({ key, ...r }),
        (e) => live && setFound({ key, error: errText(e) }),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key]);
  if (!found || found.key !== key) return <div className="ex-hint">Searching…</div>;
  if ('error' in found && found.error) return <div className="ex-hint">{found.error}</div>;
  if (!('hits' in found) || !found.hits.length) return <div className="ex-hint">No results</div>;
  const groups = groupHits(found.hits);
  const total = groups.reduce((n, g) => n + g.count, 0);
  const summary = `${total} result${total === 1 ? '' : 's'} in ${groups.length} file${groups.length === 1 ? '' : 's'}`;
  const confirmReplace = () =>
    setAsk({
      title: 'Replace All',
      detail: `Replace ${summary} with "${input.replace}"?`,
      body: (
        <ul className="ex-replace-files">
          {groups.map((g) => (
            <li key={g.path}>
              {g.path} <span className="small">({g.count})</span>
            </li>
          ))}
        </ul>
      ),
      action: 'Replace',
      icon: 'replace-all',
      run: async () => {
        try {
          const { done, skipped } = await replaceInFiles(
            groups.map((g) => g.path),
            input,
            chat,
          );
          window.dispatchEvent(new Event(FILES_CHANGED));
          toast(
            `Replaced in ${done} file${done === 1 ? '' : 's'}${skipped.length ? `, skipped ${skipped.join(', ')}` : ''}`,
          );
        } catch (e) {
          toast(errText(e), { tone: 'err' });
        }
        setRun((n) => n + 1);
      },
    });
  return (
    <div className="ex-tree ex-hits" role="tree" aria-label="Search results">
      <div className="ex-hits-bar">
        <span className="small" role="status">
          {found.more ? `First 200 results in ${groups.length} files` : summary}
        </span>
        {input.replacing && <IconButton icon="replace-all" label="Replace All" toolbar onClick={confirmReplace} />}
      </div>
      {groups.map((g) => {
        const open = !closed.has(g.path);
        const slash = g.path.lastIndexOf('/');
        const toggle = () =>
          setClosed((c) => {
            const next = new Set(c);
            if (open) next.add(g.path);
            else next.delete(g.path);
            return next;
          });
        return (
          <div key={g.path} role="group">
            <ListRow
              size="nav"
              role="treeitem"
              aria-expanded={open}
              expanded={open}
              icon={<FileIcon name={g.path.slice(slash + 1)} />}
              label={g.path.slice(slash + 1)}
              description={slash > 0 ? g.path.slice(0, slash) : undefined}
              trailing={<span className="ex-hit-count">{g.count}</span>}
              onClick={toggle}
              tabIndex={0}
            />
            {open &&
              g.hits.map((h) => (
                <ListRow
                  size="nav"
                  indent={1}
                  key={h.line}
                  role="treeitem"
                  expanded={null}
                  label={<Marked text={h.text} ranges={h.ranges} />}
                  trailing={<span className="small">{h.line}</span>}
                  onClick={() => openPreview(h.path, { openLine: h.line })}
                  tabIndex={0}
                />
              ))}
          </div>
        );
      })}
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
    </div>
  );
}
