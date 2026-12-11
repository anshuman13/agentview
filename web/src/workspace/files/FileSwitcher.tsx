import { useEffect, useMemo, useRef, useState } from 'react';
import { setUi, useCodeDir, useStore } from '../../app/store';
import { listFiles } from '../fileApi';
import { useTabs } from '../editor/tabStore';
import { FileIcon } from './FileIcon';
import { Listbox, Overlay, TextField, useReturnFocus } from '../../ui';
import { Hl, listKeys } from '../../ui/util';
import { fileCache as cache } from '../../chat/composer/composerLogic';
import '../../styles/features/palette.css';

export function FileSwitcher() {
  const open = useStore((s) => s.ui.switcherOpen);
  const changed = useStore((s) => s.recentFiles);
  const openFile = useStore((s) => s.ui.openFile);
  const cwd = useCodeDir();
  const opened = useTabs().files;
  const [files, setFiles] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useReturnFocus(open);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setQ('');
    setIdx(0);
    setFiles(cache.get(cwd) ?? []);
    listFiles()
      .then((f: string[]) => {
        cache.set(cwd, f);
        if (live) setFiles(f);
      })
      .catch(() => {
        // The switcher keeps the cached list for this folder.
      });
    setTimeout(() => input.current?.focus(), 0);
    return () => {
      live = false;
    };
  }, [open, cwd]);

  const results = useMemo(() => {
    const recent = [...new Set([...(openFile ? [openFile] : []), ...[...opened].reverse(), ...changed])];
    const isRecent = new Set(recent);
    const rank = (list: string[], sort: boolean) => {
      const m = list.map((f) => ({ f, m: match(f, q) })).filter((x) => x.m) as { f: string; m: Match }[];
      return sort ? m.sort((a, b) => b.m.score - a.m.score) : m;
    };
    return [
      ...rank(recent, !!q).map((x) => ({ ...x, recent: true })),
      ...rank(
        files.filter((f) => !isRecent.has(f)),
        !!q,
      ).map((x) => ({ ...x, recent: false })),
    ].slice(0, 50);
  }, [q, files, opened, changed, openFile]);

  useEffect(() => {
    list.current?.children[idx]?.scrollIntoView({ block: 'nearest' });
  }, [idx]);

  if (!open) return null;

  const pick = (f: string) => setUi({ openFile: f, switcherOpen: false, follow: false });

  return (
    <Overlay label="Go to file" className="switcher" onClose={() => setUi({ switcherOpen: false })}>
      <TextField
        bare
        ref={input}
        value={q}
        placeholder="Search files by name"
        aria-label="Search files by name"
        aria-controls="fs-list"
        aria-activedescendant={results[idx] ? `fs-${idx}` : undefined}
        onChange={(e) => {
          setQ(e.target.value);
          setIdx(0);
        }}
        onKeyDown={listKeys({
          count: results.length,
          idx,
          setIdx,
          onEnter: () => results[idx] && pick(results[idx].f),
          onEscape: () => setUi({ switcherOpen: false }),
        })}
      />
      <Listbox ref={list} id="fs-list" aria-label="Files">
        {results.map(({ f, m, recent }, i) => {
          const base = f.lastIndexOf('/') + 1;
          const label = i === 0 && recent ? 'recently opened' : !recent && results[i - 1]?.recent ? 'file results' : '';
          return (
            // biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: an option of the listbox its search field drives with arrows and Enter (aria-activedescendant)
            <li
              key={f}
              id={`fs-${i}`}
              // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: an li option inside the listbox ul is the ARIA listbox pattern
              role="option"
              aria-selected={i === idx}
              className={i === idx ? 'active' : ''}
              onClick={() => pick(f)}
            >
              <FileIcon name={f} />
              <span className="fs-name">
                <Hl text={f.slice(base)} from={base} hits={m.hits} />
              </span>
              <span className="fs-dir">
                <Hl text={f.slice(0, Math.max(base - 1, 0))} hits={m.hits} />
              </span>
              {label && <span className="fs-group">{label}</span>}
            </li>
          );
        })}
      </Listbox>
      {!results.length && (
        <div className="pick-empty" role="status">
          No matching results
        </div>
      )}
    </Overlay>
  );
}

type Match = { score: number; hits: number[] };

function seq(path: string, lower: string, needle: string, from: number, back: boolean): Match | null {
  const hits: number[] = [];
  let at = back ? lower.length : from - 1;
  for (let k = 0; k < needle.length; k++) {
    const ch = back ? needle[needle.length - 1 - k] : needle[k];
    at = back ? (at > from ? lower.lastIndexOf(ch, at - 1) : -1) : lower.indexOf(ch, at + 1);
    if (at < from) return null;
    hits.push(at);
  }
  if (back) hits.reverse();
  let score = 0;
  hits.forEach((h, i) => {
    const boundary = h === 0 || '/._- '.includes(path[h - 1]) || (path[h] !== lower[h] && path[h - 1] === lower[h - 1]);
    score += 1 + (hits[i - 1] === h - 1 ? 2 : 0) + (boundary ? 3 : 0);
  });
  return { score, hits };
}

export function match(path: string, q: string): Match | null {
  const needle = q.toLowerCase().replace(/\s+/g, '');
  if (!needle) return { score: 0, hits: [] };
  const lower = path.toLowerCase();
  const base = lower.lastIndexOf('/') + 1;
  const len = path.length / 100;
  const range = (s: number) => Array.from(needle, (_, i) => s + i);
  let at = lower.indexOf(needle, base);
  if (at >= 0) return { score: (at === base ? 1100 : 1000) - len, hits: range(at) };
  let m = seq(path, lower, needle, base, false);
  if (m) return { score: 600 + m.score - len, hits: m.hits };
  at = lower.lastIndexOf(needle);
  if (at >= 0) return { score: 400 - len, hits: range(at) };
  m = seq(path, lower, needle, 0, true);
  return m && { score: m.score - len, hits: m.hits };
}
