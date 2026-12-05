import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Icon } from '../ui/Icon';
import { DlIconButton, Menu, MenuItem, MenuSeparator, Pressable, Tooltip } from '../ui';
import { SCROLLBACKS, setTermSettings, termSettings } from './termSettings';
import { closeTerm, createTerm, listTerms } from './termApi';
import { notice } from '../app/store';
import { ariaKeys, keyText, MAC } from '../app/shell/keys';

const Pane = lazy(() => import('./TermPane').then((m) => ({ default: m.Pane })));

type Tab = { id: string; name: string };
type Props = { chat: string; project?: string; open: boolean; onToggle: () => void };

type BarProps = { tabs: Tab[]; active: string; pick: (id: string) => void; close: (id: string) => Promise<void>; add: () => Promise<void>; clear: () => void; max: boolean; toggleMax: () => void };

function TermBar({ tabs, active, pick, close, add, clear, max, toggleMax }: BarProps) {
  return (
    <span className="term-bar" onClick={(e) => e.stopPropagation()}>
      {tabs.map((t) => (
        <Tooltip key={t.id} text={t.name}><span className={`term-tab${t.id === active ? ' on' : ''}`} onClick={() => pick(t.id)}>
          <Icon name="terminal" small />
          <Pressable className="term-tab-name" aria-pressed={t.id === active}>{t.name}</Pressable>
          <DlIconButton icon="close" label={`Kill ${t.name}`} onClick={(e) => { e.stopPropagation(); close(t.id).catch(() => notice('Could not close the terminal')); }} />
        </span></Tooltip>
      ))}
      <DlIconButton toolbar icon="add" label="New terminal" onClick={() => add().catch(() => notice('Terminal unavailable'))} />
      <DlIconButton toolbar icon="clear-all" label={MAC ? 'Clear (⌘K)' : 'Clear'} aria-keyshortcuts={MAC ? 'Meta+K' : undefined} onClick={clear} />
      <TermMenu />
      <DlIconButton toolbar icon={max ? 'screen-normal' : 'screen-full'} label={max ? 'Restore panel size' : 'Maximize panel size'} onClick={toggleMax} />
    </span>
  );
}

function TermMenu() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLSpanElement>(null);
  const { copyOnSelect, scrollback } = termSettings();
  const set = (change: Parameters<typeof setTermSettings>[0]) => {
    setTermSettings(change);
    setOpen(false);
  };
  return (
    <span className="term-menu" ref={trigger}>
      <DlIconButton toolbar icon="ellipsis" label="Terminal settings" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} />
      {open && (
        <Menu look="dl" trigger={trigger} onClose={() => setOpen(false)}>
          <MenuItem icon={copyOnSelect ? 'check' : 'blank'} aria-checked={copyOnSelect} onClick={() => set({ copyOnSelect: !copyOnSelect })}>Copy on select</MenuItem>
          <MenuSeparator />
          {SCROLLBACKS.map((n) => (
            <MenuItem key={n} icon={n === scrollback ? 'check' : 'blank'} onClick={() => set({ scrollback: n })}>Scrollback {n.toLocaleString('en-US')} lines</MenuItem>
          ))}
        </Menu>
      )}
    </span>
  );
}

// The terminal tabs of a chat: loaded from the server, opened on first show, and reattached after a server restart.
function useTermTabs(chat: string, open: boolean, onToggle: () => void) {
  const [tabs, setTabs] = useState<Tab[] | null>(null);
  const [active, setActive] = useState('');
  const [focus, setFocus] = useState(0);
  const [gens, setGens] = useState<Record<string, number>>({});
  const wasOpen = useRef(open);
  const starting = useRef(false);
  const retries = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      retries.current.forEach(clearTimeout);
    };
  }, []);
  const load = async () => {
    const list: Tab[] = await listTerms(chat).then((r) => r.json());
    setTabs(list);
    setActive((a) => (list.some((t) => t.id === a) ? a : (list[list.length - 1]?.id ?? '')));
    return list;
  };

  const add = async () => {
    const t: Tab = await createTerm(chat).then((r) => r.json());
    setTabs((l) => [...(l ?? []), t]);
    setActive(t.id);
    setFocus((f) => f + 1);
  };

  const close = async (id: string) => {
    await closeTerm(chat, id);
    if ((await load()).length === 0) onToggle();
  };

  const gone = async (id: string) => {
    const list = await load().catch(() => null);
    if (!alive.current) return;
    // Server restarting: try again until it answers, then reattach.
    if (!list) return void retries.current.set(id, setTimeout(() => gone(id), 2000));
    retries.current.delete(id);
    if (list.some((t) => t.id === id)) setGens((g) => ({ ...g, [id]: (g[id] ?? 0) + 1 }));
    else if (list.length === 0) onToggle();
  };

  useEffect(() => {
    if (!open || !chat || starting.current) return;
    if (tabs?.length) return;
    starting.current = true;
    (tabs ? add() : load().then((l) => (l.length ? undefined : add()))).catch(() => {}).finally(() => (starting.current = false));
  }, [open, chat]);

  useEffect(() => {
    if (open && !wasOpen.current) setFocus((f) => f + 1);
    wasOpen.current = open;
  }, [open]);

  const pick = (id: string) => {
    setActive(id);
    setFocus((f) => f + 1);
  };

  // A ! command types into a tab; show that one, loading the list first when the tab is new.
  useEffect(() => {
    const show = async (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const known = tabs?.some((t) => t.id === id) || (await load().catch(() => [])).some((t) => t.id === id);
      if (known && alive.current) pick(id);
    };
    window.addEventListener('agentview:terminal', show);
    return () => window.removeEventListener('agentview:terminal', show);
  }, [tabs, chat]);
  return { tabs, active, focus, gens, add, close, gone, pick };
}

export function Terminal({ chat, project, open, onToggle }: Props) {
  const { tabs, active, focus, gens, add, close, gone, pick } = useTermTabs(chat, open, onToggle);
  const [max, setMax] = useState(false);
  const clears = useRef(new Map<string, () => void>());
  const inputs = useRef(new Map<string, (d: string) => void>());

  return (
    <>
      <Tooltip text={`Toggle the terminal (${keyText('⌘J')})`}><div className={`panel-head${open && max ? ' term-max' : ''}`} onClick={onToggle} aria-keyshortcuts={ariaKeys('⌘J')}>
        <Icon name="terminal" small />
        <span className="panel-title">Terminal</span>
        <span className="muted">{project}</span>
        <span className="spacer" />
        {open && tabs && (
          <TermBar tabs={tabs} active={active} pick={pick} close={close} add={add} clear={() => clears.current.get(active)?.()} max={max} toggleMax={() => setMax((m) => !m)} />
        )}
        <DlIconButton toolbar icon={open ? 'chevron-down' : 'chevron-up'} label={open ? 'Hide the terminal' : 'Show the terminal'} className="term-toggle" aria-expanded={open} onClick={(e) => { e.stopPropagation(); onToggle(); }} />
      </div></Tooltip>
      {chat && tabs && (
        <div className="panel-body" hidden={!open}>
          <div className="term-stack">
            <Suspense fallback={null}>
              {tabs.map((t) => (
                <Pane key={`${t.id}:${gens[t.id] ?? 0}`} id={t.id} on={t.id === active} focus={t.id === active ? focus : 0} clears={clears.current} inputs={inputs.current} onGone={() => void gone(t.id)} />
              ))}
            </Suspense>
          </div>
        </div>
      )}
    </>
  );
}
