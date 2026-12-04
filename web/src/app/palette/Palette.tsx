import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyEvent } from 'react';
import { setUi, useStore } from '../store';
import type { SavedSession } from '../../../../shared/protocol';
import { providerModes } from '../../../../shared/providers';
import { Back } from '../touch/back';
import { effortsFor } from '../../chat/capabilitiesLogic';
import { useCan } from '../../chat/useCan';
import { openSearch, useView } from '../../codex/view';
import { assistantStore, codexMeetings } from '../../codex/data';
import { transcriptHits } from '../../codex/data/ask/search';
import { useTranscriptHits } from '../../codex/meetings/list/useTranscriptHits';
import { parseQuery } from '../../../../shared/taskSearch';
import { PINS_URL, get } from '../../sessions/folders';
import { command, listKeys, save, storedStrings } from '../../ui/util';
import { KEY, MAX_ROWS, PALETTE_TABS, buildCommands, entryKey, openedKey, selIndex, nextTab, tabEntries, blankEntries, tabKeyDir, tabKinds, type PaletteTab, paletteItems, pinCommands, rankCommands, rankItems, recentItems, remember, saidItems, seeAllCount, type Command, type PaletteItem } from './paletteLogic';
import { openItem, perform } from './paletteActions';
import { clearQueries, loadRecent, rememberPicked } from '../../codex/data/ask/recent';
import { appSettings } from '../appSettings';
import { PaletteEntries, type Entry } from './PaletteEntries';
import { Chip } from '../../ui/Button';
import { usePortfolioShown } from '../../finance/usePortfolioShown';
import '../../styles/features/palette.css';

export function Palette() {
  const models = useStore((s) => s.session.models);
  const model = useStore((s) => s.session.model);
  const provider = useStore((s) => s.session.provider);
  const canEffort = useCan('effort');
  const efforts = useMemo(() => (canEffort ? effortsFor(models, model) : []), [canEffort, models, model]);
  const modes = useMemo(() => providerModes(provider), [provider]);
  const live = useStore((s) => s.live);
  const [fetched, setFetched] = useState<{ pins: string[]; saved: SavedSession[] }>({ pins: [], saved: [] });
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [tab, setTab] = useState<PaletteTab>('All');
  const [recent, setRecent] = useState(() => storedStrings(KEY));
  const list = useRef<HTMLUListElement>(null);
  const deploy = appSettings.use((s) => s.deploy);
  const providers = appSettings.use((s) => s.providers);
  const hidden = appSettings.use((s) => s.hiddenFeatures);
  const portfolio = usePortfolioShown();
  const pinned = useMemo(() => pinCommands(fetched.pins, live, fetched.saved), [fetched, live]);
  const commands = useMemo(() => [...pinned, ...buildCommands(models, deploy, efforts, providers, modes, hidden, portfolio)], [pinned, models, deploy, efforts, providers, modes, hidden, portfolio]);
  const rows = useMemo(() => rankCommands(commands, q, recent, MAX_ROWS + pinned.length), [commands, pinned, q, recent]);

  const { filter } = useView();
  const items = useMemo(() => (open ? paletteItems(assistantStore().snapshot(), filter) : []), [open, filter]);
  const [cleared, setCleared] = useState(0);
  const stored = useMemo(() => (open ? loadRecent() : { queries: [], opened: [] }), [open, cleared]);
  const recentOpened = stored.opened;
  const blank = !q.trim();
  const kinds = tabKinds(tab);
  const parsed = useMemo(() => parseQuery(open ? q : ''), [open, q]);
  const plain = parsed.words.join(' ');
  const said = useTranscriptHits(plain);
  const heard = useMemo(() => (open && plain ? transcriptHits(said, codexMeetings(assistantStore().snapshot().meetings), filter, plain, parsed.people) : []), [open, said, filter, plain, parsed]);
  const saidRows = useMemo(() => saidItems(items, heard, plain), [items, heard, plain]);
  const itemRows = useMemo(() => {
    if (kinds) return rankItems(items.filter((i) => kinds.includes(i.kind)), q, recentOpened, MAX_ROWS, Date.now(), saidRows.filter((i) => kinds.includes(i.kind)));
    return blank ? recentItems(items, recentOpened) : rankItems(items, q, recentOpened, undefined, Date.now(), saidRows);
  }, [items, q, blank, recentOpened, kinds, saidRows]);
  const total = useMemo(() => {
    const snap = assistantStore().snapshot();
    return open && !blank && snap.phase === 'ready' ? seeAllCount(snap, filter, q, heard.length) : 0;
  }, [open, blank, filter, q, heard]);
  const all: Entry[] = total > 0 ? [{ all: total }] : [];
  const entries: Entry[] = tabEntries(blank
    ? blankEntries(stored.queries, itemRows, rows)
    : [...rows.map((r) => ({ row: r })), ...itemRows.map((h) => ({ item: h })), ...all], tab);
  const idx = selIndex(entries, sel);
  const setIdx = (i: number) => setSel(entries[i] ? entryKey(entries[i]) : null);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    setFetched({ pins: [], saved: [] });
    void Promise.all([get(PINS_URL), get('/api/sessions')]).then(([pins, saved]) => !stale && pins && setFetched({ pins, saved: saved ?? [] }));
    return () => { stale = true; };
  }, [open]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const combo = (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'p';
      if (!combo && e.key !== 'F1') return;
      e.preventDefault();
      e.stopPropagation();
      setOpen((v) => !v);
      setQ('');
      setSel(null);
      setTab('All');
      setUi({ switcherOpen: false, repoPicker: false });
    };
    const onOpen = () => { setOpen(true); setQ(''); setSel(null); setTab('All'); };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('agentview:palette', onOpen);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('agentview:palette', onOpen);
    };
  }, []);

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
