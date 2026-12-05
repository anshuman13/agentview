import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyEvent } from 'react';
import { Back } from '../touch/back';
import { openSearch } from '../../codex/view';
import { command, listKeys, save, storedStrings } from '../../ui/util';
import { KEY, PALETTE_TABS, entryKey, openedKey, selIndex, nextTab, tabEntries, blankEntries, tabKeyDir, tabKinds, type PaletteTab, remember, type Command, type PaletteItem } from './paletteLogic';
import { openItem, perform } from './paletteActions';
import { clearQueries, rememberPicked } from '../../codex/data/ask/recent';
import { PaletteEntries, type Entry } from './PaletteEntries';
import { Chip } from '../../ui/Button';
import { useCommandRows, useItemRows, usePaletteOpen } from './usePalette';
import '../../styles/features/palette.css';

export function Palette() {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [tab, setTab] = useState<PaletteTab>('All');
  const [open, setOpen] = usePaletteOpen(() => { setQ(''); setSel(null); setTab('All'); });
  const [recent, setRecent] = useState(() => storedStrings(KEY));
  const [cleared, setCleared] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const rows = useCommandRows(open, q, recent);
  const { itemRows, queries, total } = useItemRows(open, q, tabKinds(tab), cleared);
  const blank = !q.trim();
  const all: Entry[] = total > 0 ? [{ all: total }] : [];
  const entries: Entry[] = tabEntries(blank
    ? blankEntries(queries, itemRows, rows)
    : [...rows.map((r) => ({ row: r })), ...itemRows.map((h) => ({ item: h })), ...all], tab);
  const idx = selIndex(entries, sel);
  const setIdx = (i: number) => setSel(entries[i] ? entryKey(entries[i]) : null);

  useEffect(() => {
    list.current?.children[idx]?.scrollIntoView({ block: 'nearest' });
  }, [idx]);

  if (!open) return null;

  const close = () => setOpen(false);
  const run = (cmd: Command) => {
    if (!cmd.pinned) {
      const next = remember(recent, cmd.id);
      setRecent(next);
      save(KEY, next);
    }
    close();
    perform(cmd.id);
  };

  const runItem = (i: PaletteItem) => {
    rememberPicked(q, openedKey(i));
    close();
    openItem(i);
  };
  const runAll = () => {
    close();
    openSearch(q);
    command('assistant');
  };
  const pickTab = (t: PaletteTab) => { setTab(t); setSel(null); };
  const keys = listKeys({ count: entries.length, idx, setIdx, onEnter: () => enter(entries[idx]), onEscape: close });
  const onKeyDown = (e: ReactKeyEvent<HTMLInputElement>) => {
    const dir = tabKeyDir(e.key, q, e.currentTarget.selectionStart, e.currentTarget.selectionEnd);
    if (!dir) return keys(e);
    e.preventDefault();
    pickTab(nextTab(tab, dir));
  };
  const fill = (query: string) => { setQ(query); setSel(null); };
  const enter = (e?: Entry) => e && ('row' in e ? run(e.row.cmd) : 'all' in e ? runAll() : 'query' in e ? fill(e.query) : runItem(e.item.item));

  return (
    <div className="overlay" onClick={close}>
      <Back close={close} />
      <div className="palette" role="dialog" aria-label="Command palette" onClick={(e) => e.stopPropagation()}>
        <div className="palette-input">
          <span className="palette-prefix">&gt;</span>
          <input
            autoFocus
            value={q}
            placeholder="Type a command"
            spellCheck={false}
            onChange={(e) => { setQ(e.target.value); setSel(null); }}
            onKeyDown={onKeyDown}
          />
        </div>
        <div className="palette-tabs" role="tablist" aria-label="Type">
          {PALETTE_TABS.map((t) => (
            <Chip key={t} size="sm" role="tab" aria-selected={t === tab} on={t === tab} tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => pickTab(t)}>{t}</Chip>
          ))}
        </div>
        <PaletteEntries list={list} entries={entries} idx={idx} blank={blank} q={q} run={run} runItem={runItem} runAll={runAll} fill={fill} clear={() => { clearQueries(); setCleared((n) => n + 1); setSel(null); }} />
        {!entries.length && <div className="palette-empty">Nothing matches</div>}
        <div className="palette-foot">Close <kbd>Esc</kbd> · Change type <kbd>← →</kbd> · Open <kbd>↵</kbd></div>
      </div>
    </div>
  );
}
