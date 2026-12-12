import { useEffect, useMemo, useState } from 'react';
import { setUi, useStore } from '../store';
import type { SavedSession } from '../../../../shared/protocol';
import { providerModes } from '../../../../shared/workspace/providers';
import { effortsFor } from '../../chat/capabilitiesLogic';
import { useCan } from '../../chat/useCan';
import { useView } from '../../hub/view';
import { assistantStore, codexMeetings } from '../../hub/data';
import { transcriptHits } from '../../hub/ask/data/search';
import { useTranscriptHits } from '../../hub/meetings/list/useTranscriptHits';
import { parseQuery } from '../../../../shared/tasks/taskSearch';
import { PINS_URL, get } from '../../sessions/pickers/folders';
import { loadRecent } from '../../hub/ask/data/recent';
import { appSettings } from '../appSettings';
import { usePortfolioShown } from '../../finance/usePortfolioShown';
import { activeEditorCommands } from '../../workspace/editor/commands';
import { SCM_COMMANDS } from '../../workspace/changes/scmCommands';
import { useGit } from '../../workspace/changes/gitStatus';
import { keyOverrides } from '../../workspace/editor/keys/keybindings';
import { commandStroke, isWorkbenchKey } from '../../workspace/editor/keys/workbenchKeys';
import { MAC } from '../shell/workbench/keys';
import {
  MAX_ROWS,
  buildCommands,
  paletteItems,
  pinCommands,
  rankCommands,
  rankItems,
  recentItems,
  saidItems,
  seeAllCount,
  type tabKinds,
} from './paletteLogic';

// ⌘⇧P or F1 toggles the palette, the agentview:palette event opens it; both start a fresh query on the All tab. Only one
// quick input is open at a time: opening the palette closes Go to file and the repo picker, and opening either of those
// closes the palette.
export function usePaletteOpen(reset: () => void) {
  const [open, setOpen] = useState(false);
  const other = useStore((s) => s.ui.switcherOpen || s.ui.repoPicker);
  useEffect(() => {
    if (other) setOpen(false);
  }, [other]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: listens once per mount; reset only calls setters
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const stroke = commandStroke(e, MAC);
      if (!(stroke && isWorkbenchKey(stroke, 'workbench.palette')) && e.key !== 'F1') return;
      e.preventDefault();
      e.stopPropagation();
      setOpen((v) => !v);
      reset();
      setUi({ switcherOpen: false, repoPicker: false });
    };
    const onOpen = () => {
      setOpen(true);
      reset();
      setUi({ switcherOpen: false, repoPicker: false });
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('agentview:palette', onOpen);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('agentview:palette', onOpen);
    };
  }, []);
  return [open, setOpen] as const;
}

// The command rows: pinned chats first (fetched each time the palette opens), then the ranked commands.
export function useCommandRows(open: boolean, q: string, recent: string[]) {
  const models = useStore((s) => s.session.models);
  const model = useStore((s) => s.session.model);
  const provider = useStore((s) => s.session.provider);
  const canEffort = useCan('effort');
  const efforts = useMemo(() => (canEffort ? effortsFor(models, model) : []), [canEffort, models, model]);
  const modes = useMemo(() => providerModes(provider), [provider]);
  const live = useStore((s) => s.live);
  const [fetched, setFetched] = useState<{ pins: string[]; saved: SavedSession[] }>({ pins: [], saved: [] });
  const deploy = appSettings.use((s) => s.deploy);
  const providers = appSettings.use((s) => s.providers);
  const hidden = appSettings.use((s) => s.hiddenFeatures);
  const portfolio = usePortfolioShown();
  const overrides = keyOverrides.use();
  const repo = useGit().status !== null;
  const pinned = useMemo(() => pinCommands(fetched.pins, live, fetched.saved), [fetched, live]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: buildCommands reads the key changes itself
  const commands = useMemo(
    () => [
      ...pinned,
      ...buildCommands(models, deploy, efforts, providers, modes, hidden, portfolio),
      ...(open ? activeEditorCommands() : []),
      ...(repo ? SCM_COMMANDS : []),
    ],
    [pinned, models, deploy, efforts, providers, modes, hidden, portfolio, open, overrides, repo],
  );
  useEffect(() => {
    if (!open) return;
    let stale = false;
    setFetched({ pins: [], saved: [] });
    void Promise.all([get(PINS_URL), get('/api/sessions')]).then(
      ([pins, saved]) => !stale && pins && setFetched({ pins, saved: saved ?? [] }),
    );
    return () => {
      stale = true;
    };
  }, [open]);
  return useMemo(() => rankCommands(commands, q, recent, MAX_ROWS + pinned.length), [commands, pinned, q, recent]);
}

// The Codex rows: tasks, meetings and the rest ranked for the query and tab, transcript hits, the recent searches
// and the See all count. `cleared` reloads the recent searches after Clear.
export function useItemRows(open: boolean, q: string, kinds: ReturnType<typeof tabKinds>, cleared: number) {
  const { filter } = useView();
  const items = useMemo(() => (open ? paletteItems(assistantStore().snapshot(), filter) : []), [open, filter]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: cleared is the trigger that rereads recent searches after Clear
  const stored = useMemo(() => (open ? loadRecent() : { queries: [], opened: [] }), [open, cleared]);
  const recentOpened = stored.opened;
  const blank = !q.trim();
  const parsed = useMemo(() => parseQuery(open ? q : ''), [open, q]);
  const plain = parsed.words.join(' ');
  const said = useTranscriptHits(plain);
  const heard = useMemo(
    () =>
      open && plain
        ? transcriptHits(said, codexMeetings(assistantStore().snapshot().meetings), filter, plain, parsed.people)
        : [],
    [open, said, filter, plain, parsed],
  );
  const saidRows = useMemo(() => saidItems(items, heard, plain), [items, heard, plain]);
  const itemRows = useMemo(() => {
    if (kinds)
      return rankItems(
        items.filter((i) => kinds.includes(i.kind)),
        q,
        recentOpened,
        MAX_ROWS,
        Date.now(),
        saidRows.filter((i) => kinds.includes(i.kind)),
      );
    return blank
      ? recentItems(items, recentOpened)
      : rankItems(items, q, recentOpened, undefined, Date.now(), saidRows);
  }, [items, q, blank, recentOpened, kinds, saidRows]);
  const total = useMemo(() => {
    const snap = assistantStore().snapshot();
    return open && !blank && snap.phase === 'ready' ? seeAllCount(snap, filter, q, heard.length) : 0;
  }, [open, blank, filter, q, heard]);
  return { itemRows, queries: stored.queries, total };
}
