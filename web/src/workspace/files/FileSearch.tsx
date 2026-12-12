import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../app/store';
import { openCompare, openPreview } from '../editor/tabs/tabStore';
import { Confirm, IconButton, ListRow, toast, type ConfirmRequest } from '../../ui';
import { FileIcon } from './FileIcon';
import type { SearchHit, SearchReply } from '../../../../shared/protocol';
import { FILES_CHANGED, searchFiles } from '../fileApi';
import { errText } from '../../../../shared/util';
import { canUndoReplace, previewPath, replaceInFiles, undoReplace, type ReplaceTarget } from './searchReplace';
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

const lineKey = (h: SearchHit) => `${h.path}\n${h.line}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Results of the Files pane's search grouped by file with match counts; a tap opens the file at the line. With
// Replace shown, a line or file replaces or is dismissed from its hover buttons, a line opens a compare of the file
// before and after the replace, and Replace All rewrites the remaining files after a Confirm.
export function FileSearch({ input }: { input: SearchInput }) {
  const chat = useStore((s) => s.session.id);
  const [found, setFound] = useState<Found | null>(null);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const [round, setRound] = useState(0);
  const opts = optionsOf(input);
  const q = input.regex ? input.q : input.q.trim();
  const key = JSON.stringify([q, opts]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: key holds the query and options, round reruns it
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      searchFiles(q, opts).then(
        (r) => {
          if (!live) return;
          setGone(new Set());
          setFound({ key, ...r });
        },
        (e) => live && setFound({ key, error: errText(e) }),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key, round]);
  const replaceAll = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!input.replacing) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.altKey && e.metaKey && e.key === 'Enter')) return;
      if (!(e.target as Element).closest?.('.ex-search-form, .ex-hits')) return;
      e.preventDefault();
      replaceAll.current?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [input.replacing]);
  const undo = useRef(async () => {
    try {
      const r = await undoReplace();
      if (!r) return;
      window.dispatchEvent(new Event(FILES_CHANGED));
      setRound((n) => n + 1);
      toast(
        `Undid replace in ${plural(r.restored, 'file')}${r.skipped.length ? `, skipped ${r.skipped.join(', ')} (changed since)` : ''}`,
      );
    } catch (e) {
      toast(errText(e), { tone: 'err' });
    }
  });
  // ⌘Z in the results, on the form's buttons or with nothing focused undoes the last replace; text fields keep their own.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z' || !canUndoReplace()) return;
      const t = e.target as HTMLElement;
      const field = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA';
      if (!(t === document.body || t.closest?.('.ex-hits, .ex-hint') || (!field && t.closest?.('.ex-search-form'))))
        return;
      e.preventDefault();
      void undo.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  if (!found || found.key !== key) return <div className="ex-hint">Searching…</div>;
  if ('error' in found && found.error) return <div className="ex-hint">{found.error}</div>;
  if (!('hits' in found) || !found.hits.length) return <div className="ex-hint">No results</div>;
  const groups = groupHits(found.hits.filter((h) => !gone.has(h.path) && !gone.has(lineKey(h))));
  if (!groups.length) return <div className="ex-hint">No results</div>;
  const total = groups.reduce((n, g) => n + g.count, 0);
  const summary = `${plural(total, 'result')} in ${plural(groups.length, 'file')}`;
  const drop = (keys: string[]) => setGone((s) => new Set([...s, ...keys]));
  // A file with a line dismissed or replaced replaces only its listed lines; otherwise every match in it.
  const targetOf = (g: Group): ReplaceTarget => ({
    path: g.path,
    lines: found.hits.some((h) => h.path === g.path && gone.has(lineKey(h))) ? g.hits.map((h) => h.line) : null,
  });
  const replace = async (targets: ReplaceTarget[], keys: string[], report = false) => {
    try {
      const { done, skipped } = await replaceInFiles(targets, input, chat);
      window.dispatchEvent(new Event(FILES_CHANGED));
      drop(keys.filter((k) => !skipped.some((p) => k === p || k.startsWith(`${p}\n`))));
      const text = `Replaced in ${plural(done, 'file')}${skipped.length ? `, skipped ${skipped.join(', ')}` : ''}`;
      if (done) toast(text, { undo: () => void undo.current() });
      else if (report || skipped.length) toast(text);
    } catch (e) {
      toast(errText(e), { tone: 'err' });
    }
  };
  const replaceLine = (h: SearchHit) => void replace([{ path: h.path, lines: [h.line] }], [lineKey(h)]);
  replaceAll.current = () =>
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
      run: () =>
        replace(
          groups.map(targetOf),
          groups.map((g) => g.path),
          true,
        ),
    });
  return (
    <div className="ex-tree ex-hits" role="tree" aria-label="Search results">
      <div className="ex-hits-bar">
        <span className="small" role="status">
          {found.more ? `First 200 results in ${plural(groups.length, 'file')}` : summary}
        </span>
        {input.replacing && (
          <IconButton icon="replace-all" label="Replace All" toolbar onClick={() => replaceAll.current?.()} />
        )}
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
        const dismiss = (label: string, keys: string[]) => (
          <IconButton icon="close" label={label} onClick={() => drop(keys)} />
        );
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
              actions={
                <>
                  {input.replacing && (
                    <IconButton
                      icon="replace-all"
                      label="Replace All in File"
                      onClick={() => void replace([targetOf(g)], [g.path])}
                    />
                  )}
                  {dismiss('Dismiss', [g.path])}
                </>
              }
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
                  actions={
                    <>
                      {input.replacing && (
                        <IconButton icon="replace" label="Replace (⇧⌘1)" onClick={() => replaceLine(h)} />
                      )}
                      {dismiss('Dismiss', [lineKey(h)])}
                    </>
                  }
                  onKeyDown={(e) => {
                    if (!input.replacing || !e.metaKey || !e.shiftKey || e.code !== 'Digit1') return;
                    e.preventDefault();
                    replaceLine(h);
                  }}
                  onClick={() =>
                    input.replacing
                      ? openCompare(h.path, previewPath(targetOf(g), input))
                      : openPreview(h.path, { openLine: h.line })
                  }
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
