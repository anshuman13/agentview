import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyEvent } from 'react';
import { openSearch } from '../../hub/view';
import { command, listKeys, save, storedStrings } from '../../ui/util';
import {
  KEY,
  PALETTE_TABS,
  entryKey,
  openedKey,
  selIndex,
  nextTab,
  tabEntries,
  blankEntries,
  tabKeyDir,
  tabKinds,
  type PaletteTab,
  remember,
  type Command,
  type PaletteEntry,
  type PaletteItem,
} from './paletteLogic';
import { openItem, perform } from './paletteActions';
import { clearQueries, rememberPicked } from '../../hub/ask/data/recent';
import { PaletteEntries } from './PaletteEntries';
import { Kbd, Overlay, SegmentedControl, TextField } from '../../ui';
import { useCommandRows, useItemRows, usePaletteOpen } from './usePalette';
import '../../styles/features/palette.css';

const TAB_OPTIONS = PALETTE_TABS.map((t) => ({ value: t, label: t }));

export function Palette() {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [tab, setTab] = useState<PaletteTab>('All');
  const [open, setOpen] = usePaletteOpen(() => {
    setQ('');
    setSel(null);
    setTab('All');
  });
  const [recent, setRecent] = useState(() => storedStrings(KEY));
  const [cleared, setCleared] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const rows = useCommandRows(open, q, recent);
  const { itemRows, queries, total } = useItemRows(open, q, tabKinds(tab), cleared);
  const blank = !q.trim();
  const all: PaletteEntry[] = total > 0 ? [{ all: total }] : [];
  const entries: PaletteEntry[] = tabEntries(
    blank
      ? blankEntries(queries, itemRows, rows)
      : [...rows.map((r) => ({ row: r })), ...itemRows.map((h) => ({ item: h })), ...all],
    tab,
  );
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
  const pickTab = (t: PaletteTab) => {
    setTab(t);
    setSel(null);
  };
  const keys = listKeys({ count: entries.length, idx, setIdx, onEnter: () => enter(entries[idx]), onEscape: close });
  const onKeyDown = (e: ReactKeyEvent<HTMLInputElement>) => {
    const dir = tabKeyDir(e.key, q, e.currentTarget.selectionStart, e.currentTarget.selectionEnd);
    if (!dir) return keys(e);
    e.preventDefault();
    pickTab(nextTab(tab, dir));
  };
  const fill = (query: string) => {
    setQ(query);
    setSel(null);
  };
  const enter = (e?: PaletteEntry) =>
    e && ('row' in e ? run(e.row.cmd) : 'all' in e ? runAll() : 'query' in e ? fill(e.query) : runItem(e.item.item));

  return (
    <Overlay label="Command palette" className="palette" onClose={close}>
      <div className="palette-input">
        <span className="palette-prefix">&gt;</span>
        <TextField
          bare
          aria-label="Type a command"
          autoFocus
          value={q}
          placeholder="Type a command"
          spellCheck={false}
          onChange={(e) => {
            setQ(e.target.value);
            setSel(null);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: mousedown only keeps focus in the search field; the tabs are buttons */}
      <div className="palette-tabs" onMouseDown={(e) => e.preventDefault()}>
        <SegmentedControl label="Type" options={TAB_OPTIONS} value={tab} onChange={pickTab} />
      </div>
      <PaletteEntries
        list={list}
        entries={entries}
        idx={idx}
        blank={blank}
        q={q}
        run={run}
        runItem={runItem}
        runAll={runAll}
        fill={fill}
        clear={() => {
          clearQueries();
          setCleared((n) => n + 1);
          setSel(null);
        }}
      />
      {!entries.length && (
        <div className="pick-empty" role="status">
          No matching results
        </div>
      )}
      <div className="palette-foot">
        Close <Kbd>Esc</Kbd> · Change type <Kbd>← →</Kbd> · Open <Kbd>↵</Kbd>
      </div>
    </Overlay>
  );
}
