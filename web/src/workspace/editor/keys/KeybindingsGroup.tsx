import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button, Dialog, IconButton, Kbd, Table, TextField, type TableColumn } from '../../../ui';
import { GroupHead } from '../../../app/shell/settings/GroupHead';
import { Setting, useSettingsSearch } from '../../../app/shell/settings/settingsSearch';
import { keyText, MAC } from '../../../app/shell/workbench/keys';
import { keyLabel } from '../commands';
import { VSCODE_KEYS } from '../keymap';
import { TS_KEYS } from '../ts/tsClient';
import { DIFF_KEYS } from '../../changes/diffNav';
import { keyConflicts, keyOverrides, normalKey, setKeyOverride, strokeOf, withOverrides } from './keybindings';
import { keyRows, WORKBENCH_KEYS, type KeyRow } from './workbenchKeys';
import './keybindings.css';

const EDITOR_KEYS = [...VSCODE_KEYS, ...TS_KEYS, ...DIFF_KEYS];
// Every binding a new key could clash with: editor and workbench keys, the file view's ⌘S included.
const ALL_KEYS = [
  ...EDITOR_KEYS.filter((b) => !b.id?.startsWith('workbench.')),
  ...WORKBENCH_KEYS,
  { key: 'Mod-s', label: 'File: Save' },
];

const shown = (key: string) => (key ? keyText(keyLabel(key)) : '');

// Rows whose label or key has the text, or whose key is or starts with the recorded strokes.
function filterRows(rows: KeyRow[], query: string, strokes: string[] | null) {
  if (strokes) {
    if (!strokes.length) return rows;
    const k = normalKey(strokes.join(' '));
    return rows.filter((r) => r.key && (normalKey(r.key) === k || normalKey(r.key).startsWith(`${k} `)));
  }
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((r) => [r.label, shown(r.key), keyLabel(r.key)].some((t) => t.toLowerCase().includes(q)));
}

// Keys pressed into a field: each stroke adds to a chord of at most two, a third starts over.
function useStrokes() {
  const [strokes, setStrokes] = useState<string[]>([]);
  const press = (e: KeyboardEvent) => {
    const stroke = strokeOf(e.nativeEvent, MAC);
    if (!stroke) return;
    setStrokes((s) => (s.length >= 2 ? [stroke] : [...s, stroke]));
  };
  return [strokes, setStrokes, press] as const;
}

const own = (e: KeyboardEvent) => {
  e.preventDefault();
  e.stopPropagation();
};

function RecordDialog({ row, onClose }: { row: KeyRow; onClose: () => void }) {
  const [strokes, , press] = useStrokes();
  const field = useRef<HTMLInputElement>(null);
  // After the dialog has opened, which focuses the dialog itself.
  useEffect(() => {
    const frame = requestAnimationFrame(() => field.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  const key = strokes.join(' ');
  const conflicts = key ? keyConflicts(withOverrides(ALL_KEYS, keyOverrides.get()), row.id, key) : [];
  const save = () => {
    const fallback = keyRows(EDITOR_KEYS, {}).find((b) => b.id === row.id)?.key;
    setKeyOverride(row.id, normalKey(key) === normalKey(fallback ?? '') ? null : key);
  };
  return (
    <Dialog
      title={`Change Keybinding: ${row.label}`}
      size="sm"
      onClose={onClose}
      actions={(close) => (
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!key}
            onClick={() => {
              save();
              close();
            }}
          >
            Save
          </Button>
        </>
      )}
    >
      {(close) => (
        <TextField
          ref={field}
          size="sm"
          readOnly
          aria-label="Press the new keys"
          hint={conflicts.length ? undefined : 'Up to two strokes, as in ⌘K ⌘F. Enter saves, Esc cancels.'}
          error={conflicts.length ? `Also bound to ${conflicts.join(', ')}` : undefined}
          placeholder="Press the keys, then Enter"
          value={strokes.map(shown).join(' ')}
          onKeyDown={(e) => {
            if (e.key === 'Escape' || e.key === 'Tab') return;
            own(e);
            if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
              if (key) {
                save();
                close();
              }
              return;
            }
            press(e);
          }}
        />
      )}
    </Dialog>
  );
}

// The Keyboard Shortcuts group of Settings: every editor and workbench command with its key, a filter by text or by pressed keys,
// and per row a change (record a key or a two-stroke chord) and a reset.
export function KeybindingsGroup({ onBack }: { onBack: () => void }) {
  const { query: search } = useSettingsSearch();
  const overrides = keyOverrides.use();
  const rows = keyRows(EDITOR_KEYS, overrides);
  const [query, setQuery] = useState('');
  const [byKey, setByKey] = useState(false);
  const [strokes, setStrokes, press] = useStrokes();
  const [editing, setEditing] = useState<KeyRow | null>(null);
  const filterField = useRef<HTMLInputElement>(null);
  if (search)
    return (
      <section className="st-group" aria-label="Keyboard Shortcuts">
        <GroupHead title="Keyboard Shortcuts" onBack={onBack} />
        {rows.map((r) => (
          <Setting key={r.id} label={r.label} hint={shown(r.key) || undefined} />
        ))}
      </section>
    );
  const columns: TableColumn<KeyRow>[] = [
    { key: 'label', header: 'Command', width: 'fill' },
    {
      key: 'key',
      header: 'Keybinding',
      width: 'fit',
      render: (r) => (r.key ? <Kbd>{shown(r.key)}</Kbd> : <span className="kb-none">-</span>),
    },
    { key: 'when', header: 'When', width: 'fit' },
    { key: 'source', header: 'Source', width: 'fit', render: (r) => (r.user ? 'User' : 'Default') },
    {
      key: 'reset',
      header: '',
      width: 'fit',
      render: (r) => (
        <span className="kb-actions">
          <IconButton icon="edit" label={`Change keybinding of ${r.label}`} onClick={() => setEditing(r)} />
          {r.user && (
            <IconButton
              icon="discard"
              label={`Reset keybinding of ${r.label}`}
              onClick={(e) => {
                e.stopPropagation();
                setKeyOverride(r.id, null);
              }}
            />
          )}
        </span>
      ),
    },
  ];
  const shownRows = filterRows(rows, query, byKey ? strokes : null);
  return (
    <section className="st-group kb-group" aria-label="Keyboard Shortcuts">
      <GroupHead title="Keyboard Shortcuts" onBack={onBack} />
      <div className="kb-filter">
        <TextField
          ref={filterField}
          size="sm"
          autoFocus
          readOnly={byKey}
          aria-label={byKey ? 'Press keys to filter' : 'Filter keybindings'}
          placeholder={byKey ? 'Press keys to filter by keybinding' : 'Type to filter by command or key'}
          value={byKey ? strokes.map(shown).join(' ') : query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (!byKey) {
              if (e.key === 'Escape' && query) {
                own(e);
                setQuery('');
              }
              return;
            }
            if (e.key === 'Tab') return;
            own(e);
            if (e.key === 'Escape') setStrokes([]);
            else press(e);
          }}
        />
        <IconButton
          icon="record-keys"
          label="Record keys"
          on={byKey}
          onClick={() => {
            setByKey(!byKey);
            setStrokes([]);
            filterField.current?.focus();
          }}
        />
      </div>
      <Table
        size="sm"
        label="Keybindings"
        className="kb-table"
        columns={columns}
        rows={shownRows}
        rowKey={(r) => r.id}
        onRow={(r) => setEditing(r)}
        empty="No keybinding matches"
      />
      {editing && <RecordDialog row={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}
