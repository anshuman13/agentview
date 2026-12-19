import { useEffect, useMemo, useRef, useState } from 'react';
import { setUi, useCodeDir, useStore } from '../../app/store';
import { listFiles } from '../fileApi';
import { openPreview, useTabs } from '../editor/tabs/tabStore';
import { isCompare } from '../editor/tabs/tabs';
import { FileIcon } from './FileIcon';
import { useSymbolPick } from './symbolPick';
import { type SwitcherPick, takePick, takePrefix } from './switcherPrefix';
import { match, type Match } from './fuzzyMatch';
import { Listbox, OneLine, Overlay, TextField, useReturnFocus } from '../../ui';
import { Icon } from '../../ui/Icon';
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
  const [picker, setPicker] = useState<SwitcherPick | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useReturnFocus(open);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setQ(takePrefix());
    setPicker(takePick());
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
    // A pick handler compares against the active file, so that file is left out.
    const skip = picker ? openFile : null;
    const recent = [...new Set([...(openFile ? [openFile] : []), ...[...opened].reverse(), ...changed])].filter(
      (f) => f !== skip && !isCompare(f),
    );
    const isRecent = new Set([...recent, skip]);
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
  }, [q, files, opened, changed, openFile, picker]);

  const symbols = useSymbolPick(open, q);
  const count = symbols ? symbols.rows.length : results.length;

  useEffect(() => {
    list.current?.children[idx]?.scrollIntoView({ block: 'nearest' });
  }, [idx]);

  if (!open) return null;

  const pick = (f: string) => {
    if (!picker) return openPreview(f, { switcherOpen: false });
    setUi({ switcherOpen: false });
    picker.run(f);
  };

  return (
    <Overlay label="Go to file" className="switcher" onClose={() => setUi({ switcherOpen: false })}>
      <TextField
        bare
        ref={input}
        value={q}
        placeholder={picker?.placeholder ?? 'Search files by name (@ symbols, # workspace symbols, : line)'}
        aria-label="Search files by name"
        aria-controls="fs-list"
        aria-activedescendant={idx < count ? `fs-${idx}` : undefined}
        onChange={(e) => {
          setQ(e.target.value);
          setIdx(0);
        }}
        onKeyDown={listKeys({
          count,
          idx,
          setIdx,
          onEnter: () => (symbols ? symbols.rows[idx]?.run() : results[idx] && pick(results[idx].f)),
          onEscape: () => setUi({ switcherOpen: false }),
        })}
      />
      <Listbox ref={list} id="fs-list" aria-label={symbols ? 'Symbols' : 'Files'}>
        {symbols?.rows.map((r, i) => (
          // biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: an option of the listbox its search field drives with arrows and Enter (aria-activedescendant)
          <li
            key={r.key}
            id={`fs-${i}`}
            // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: an li option inside the listbox ul is the ARIA listbox pattern
            role="option"
            aria-selected={i === idx}
            className={i === idx ? 'active' : ''}
            onClick={r.run}
          >
            {r.depth > 0 && <span className="fs-indent" data-depth={Math.min(r.depth, 4)} />}
            <Icon name={r.icon} small />
            <OneLine inRow className="fs-name" full={r.name}>
              <Hl text={r.name} hits={r.hits} />
            </OneLine>
            <OneLine inRow className="fs-dir">
              {r.detail}
            </OneLine>
          </li>
        ))}
        {!symbols &&
          results.map(({ f, m, recent }, i) => {
            const base = f.lastIndexOf('/') + 1;
            const label =
              i === 0 && recent ? 'recently opened' : !recent && results[i - 1]?.recent ? 'file results' : '';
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
                <OneLine inRow className="fs-name" full={f.slice(base)}>
                  <Hl text={f.slice(base)} from={base} hits={m.hits} />
                </OneLine>
                <OneLine inRow className="fs-dir" full={f.slice(0, Math.max(base - 1, 0))}>
                  <Hl text={f.slice(0, Math.max(base - 1, 0))} hits={m.hits} />
                </OneLine>
                {label && <span className="fs-group">{label}</span>}
              </li>
            );
          })}
      </Listbox>
      {!count && (
        <div className="pick-empty" role="status">
          {symbols ? symbols.empty : 'No matching results'}
        </div>
      )}
    </Overlay>
  );
}
