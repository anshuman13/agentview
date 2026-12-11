import { useEffect, useRef, useState } from 'react';
import { embedded } from '../../store';
import { EmptyState, Kbd, Overlay, TextField } from '../../../ui';
import { keyText, MAC } from './keys';
import { useQuickEntry } from '../../runtime/quickEntry';
import '../../../styles/features/palette.css';

const QUICK_ENTRY = '⇧⌘Space';

export const SHORTCUTS: { group: string; rows: { key: string; label: string }[] }[] = [
  {
    group: 'Chat',
    rows: [
      { key: '⌘O', label: 'Start a chat in a repo' },
      { key: '⌘F', label: 'Find in the chat, or search in Codex' },
      { key: '⌘;', label: 'Ask in a side chat beside this one' },
      { key: 'Enter', label: 'Send; Shift+Enter for a new line' },
      { key: 'Tab', label: 'Accept the suggested command or the ghost text' },
      { key: 'Shift+Tab', label: 'Cycle the permission mode' },
      { key: '⇧⌘I', label: 'Choose the model' },
      { key: '⇧⌘M', label: 'Choose the permission mode (in the editor: Problems)' },
      { key: '⇧⌘E', label: 'Choose the effort' },
      { key: '↑ / ↓', label: 'Step through sent prompts when the box is empty' },
    ],
  },
  {
    group: 'Navigation',
    rows: [
      { key: '⌘P', label: 'Open a file' },
      { key: '⇧⌘P or F1', label: 'Command palette' },
      { key: '⌘I', label: 'Focus the assistant' },
      { key: '⌘E', label: 'Switch between file and browser' },
      { key: '⌘N', label: 'New untitled file in the editor' },
      { key: '⇧⌘S', label: 'Save the shown file under another path (Save As)' },
      { key: '⌘W', label: 'Close the shown file tab' },
      { key: '⇧⌘T', label: 'Reopen the last closed file' },
      { key: '⌘\\', label: 'Split the editor into two groups' },
      { key: '⌘1 / ⌘2', label: 'Focus the left or right editor group' },
      { key: '⌃⌘← / ⌃⌘→', label: 'Move the file tab into the left or right editor group' },
      { key: '⌥⌘← / ⌥⌘→, ⇧⌘[ / ⇧⌘] or ⌃⇧Tab / ⌃Tab', label: 'Previous or next file tab' },
      { key: '⌘,', label: 'Open Settings with the search focused' },
      { key: 'j / k or arrows', label: 'Move between chats in Sessions; Enter opens' },
      { key: '⇧⌘] / ⇧⌘[', label: 'Next or previous open chat in Sessions, wraps' },
      { key: '⌥⇧↓ / ⌥⇧↑', label: 'Next or previous unread open chat (Done or Needs you)' },
    ],
  },
  {
    group: 'Panels',
    rows: [
      { key: '⌘B', label: 'Toggle the sidebar' },
      { key: '⌥⌘B', label: 'Toggle the task box' },
      { key: '⌘J', label: 'Toggle the terminal' },
      { key: '⌘K', label: 'Clear the terminal' },
      { key: QUICK_ENTRY, label: 'Show the desktop window app with the composer focused (desktop window app only)' },
      { key: '⌘Enter', label: 'Commit in Source Control' },
      { key: '⌥Enter', label: "Comment on the caret's line in a diff" },
    ],
  },
  {
    group: 'Tasks',
    rows: [
      { key: 'j / k', label: 'Move between tasks; Enter or Space opens, Esc closes, x done, s snooze, Delete removes' },
      { key: 'n', label: 'New task for today' },
      { key: '/', label: 'Search tasks' },
    ],
  },
  {
    group: 'Permissions and Questions',
    rows: [
      { key: 'y / n / a', label: 'Allow, deny or always allow the top permission card' },
      { key: '1-9', label: 'Pick an answer on the top question card' },
    ],
  },
  {
    group: 'General',
    rows: [
      { key: '?', label: 'Show this list' },
      { key: '⌘K ⌘S', label: 'Keyboard Shortcuts: see and change the editor keys' },
      { key: 'Esc', label: 'Close a popup or clear a filter' },
    ],
  },
];

export function filterShortcuts(groups: typeof SHORTCUTS, query: string, mac = MAC) {
  const q = query.trim().toLowerCase();
  if (!q) return groups;
  const hit = (r: { key: string; label: string }) =>
    [r.label, r.key, keyText(r.key, mac)].some((t) => t.toLowerCase().includes(q));
  return groups.map((g) => ({ ...g, rows: g.rows.filter(hit) })).filter((g) => g.rows.length);
}

// The desktop app could not register ⇧⌘Space, so its row says so instead of advertising it (DESK-11).
function markQuickEntryTaken(groups: typeof SHORTCUTS) {
  return groups.map((g) => ({
    ...g,
    rows: g.rows.map((r) =>
      r.key === QUICK_ENTRY
        ? { ...r, label: 'Unavailable: another app holds this key. Shows the desktop window app' }
        : r,
    ),
  }));
}

const inField = (el: Element | null) =>
  !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || (el as HTMLElement).isContentEditable);

export function Shortcuts() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (embedded) return;
    const onOpen = () => {
      setQuery('');
      setOpen(true);
    };
    window.addEventListener('agentview:shortcuts', onOpen);
    return () => window.removeEventListener('agentview:shortcuts', onOpen);
  }, []);

  useEffect(() => {
    if (embedded) return;
    const onKey = (e: KeyboardEvent) => {
      if (open && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (query) setQuery('');
        else setOpen(false);
        return;
      }
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || inField(document.activeElement)) return;
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      } else if (!document.querySelector('.overlay, dialog[open], [role="dialog"]')) {
        e.preventDefault();
        window.dispatchEvent(new Event('agentview:shortcuts'));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, query]);

  if (!open) return null;
  return <ShortcutsOverlay query={query} setQuery={setQuery} close={() => setOpen(false)} />;
}

function ShortcutsOverlay({
  query,
  setQuery,
  close,
}: {
  query: string;
  setQuery: (q: string) => void;
  close: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  const { taken } = useQuickEntry();
  const groups = filterShortcuts(taken ? markQuickEntryTaken(SHORTCUTS) : SHORTCUTS, query);
  return (
    <Overlay label="Keyboard shortcuts" className="shortcuts" onClose={close}>
      <h2>Keyboard shortcuts</h2>
      <div className="palette-input shortcuts-search">
        <TextField
          bare
          ref={ref}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search shortcuts"
          aria-label="Search shortcuts"
          spellCheck={false}
        />
      </div>
      <div className="shortcuts-list">
        {!groups.length && <EmptyState look="line" title="No shortcuts match" />}
        {groups.map((g) => (
          <section key={g.group}>
            <h3>{g.group}</h3>
            <ul>
              {g.rows.map((r) => (
                <li key={r.key}>
                  <span>{r.label}</span>
                  <Kbd>{keyText(r.key)}</Kbd>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Overlay>
  );
}
