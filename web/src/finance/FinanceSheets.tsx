import { useEffect, useRef, useState } from 'react';
import { loadErrorText } from '../../../shared/chat/loadError';
import { errText } from '../../../shared/util';
import { Dialog, Button, IconButton, TextField, toast } from '../ui';
import { Icon } from '../ui/Icon';
import { useFileDrop } from '../ui/hooks/useFileDrop';
import { cx } from '../ui/util';

import type { PersonalChange, PersonalData } from '../../../shared/finance/personal';
import { uploadStatement } from './financeApi';
import { changePersonal } from './personalApi';
import {
  editFields,
  editTitle,
  formChange,
  initialForm,
  linesLabel,
  removeChange,
  type Form,
  type Line,
  type PersonalEdit,
} from './personalForm';

export const statementFiles = (files: File[]) => files.filter((f) => /\.csv$/i.test(f.name) || f.type === 'text/csv');
export const STATEMENT_DROP = {
  accept: statementFiles,
  onRefused: () => toast('Only IB activity statement CSV files can be uploaded'),
};

type Result = { name: string; text: string; ok?: boolean };

const loadError = (e: unknown) => loadErrorText(errText(e));

// Uploads IB activity statement CSVs one by one and lists what each added; `files` starts with a page drop.
export function UploadSheet({
  files,
  onClose,
  onUploaded,
}: {
  files?: File[];
  onClose: () => void;
  onUploaded: () => void;
}) {
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const upload = async (picked: File[]) => {
    if (!picked.length) return;
    setBusy(true);
    for (const f of picked) {
      setResults((r) => [...r, { name: f.name, text: 'Uploading…' }]);
      const done = await uploadStatement(f, f.name).then(
        (r) => ({ text: r.message, ok: true }),
        (e) => ({ text: loadError(e), ok: false }),
      );
      setResults((r) => [...r.slice(0, -1), { name: f.name, ...done }]);
    }
    setBusy(false);
    onUploaded();
  };
  const first = useRef(files);
  useEffect(() => {
    const f = first.current;
    first.current = undefined;
    if (f) void upload(f);
  }, []);
  const drop = useFileDrop((f) => void upload(f), { ...STATEMENT_DROP, enabled: !busy });
  return (
    <Dialog bare title="Upload statement" onClose={onClose}>
      <h2 className="fn-sheet-title">Upload statement</h2>
      <div className={cx('fn-upload', drop.over && 'fn-drop')} {...drop.props}>
        <p className="fn-note">
          An IB activity statement CSV adds history older than the daily sync returns: dividends, fees and old trades.
          Rows already saved are skipped.
        </p>
        <TextField
          bare
          ref={picker}
          hidden
          type="file"
          multiple
          accept=".csv,text/csv"
          onChange={(e) => {
            void upload(statementFiles([...(e.target.files ?? [])]));
            e.target.value = '';
          }}
        />
        <Button small icon="cloud-upload" disabled={busy} onClick={() => picker.current?.click()}>
          {busy ? 'Uploading…' : 'Choose CSV file'}
        </Button>
        <span className="fn-note">or drop it here</span>
        {results.length > 0 && (
          <ul className="fn-results" aria-live="polite">
            {results.map((r, i) => (
              <li key={i} className={cx(r.ok === false && 'fn-bad')}>
                <Icon name={r.ok === undefined ? 'loading' : r.ok ? 'check' : 'error'} spin={r.ok === undefined} />
                <span>
                  <span className="fn-file">{r.name}</span>: {r.text}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="fn-actions">
        <Button small variant="primary" onClick={onClose}>
          {results.length && !busy ? 'Done' : 'Close'}
        </Button>
      </div>
    </Dialog>
  );
}

// Edits one My finances section, cash account or payslip month, posts one change and reloads the view.
export function PersonalSheet({
  edit,
  data,
  onClose,
  onSaved,
}: {
  edit: PersonalEdit;
  data: PersonalData;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<Form>(() => initialForm(edit, data));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = editTitle(edit);
  const lineLabel = linesLabel(edit);
  const remove = removeChange(edit);
  const post = (change: PersonalChange | null, err?: string) => {
    if (!change) return setError(err ?? null);
    setBusy(true);
    setError(null);
    changePersonal(change)
      .then(
        () => {
          onSaved();
          onClose();
        },
        (e) => setError(loadError(e)),
      )
      .finally(() => setBusy(false));
  };
  const save = () => {
    const r = formChange(edit, form);
    'error' in r ? post(null, r.error) : post(r.change);
  };
  const setValue = (key: string, value: string) => setForm((f) => ({ ...f, values: { ...f.values, [key]: value } }));
  const setLine = (i: number, line: Partial<Line>) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...line } : l)) }));
  return (
    <Dialog bare title={title} onClose={onClose}>
      <h2 className="fn-sheet-title">{title}</h2>
      <form
        className="fn-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {editFields(edit).map((f) => (
          <label key={f.key} className="fn-field">
            <span className="fn-note">{f.label}</span>
            <TextField
              bare
              type={f.kind === 'day' ? 'date' : f.kind === 'month' ? 'month' : 'text'}
              inputMode={f.kind === 'number' ? 'decimal' : undefined}
              value={form.values[f.key] ?? ''}
              onChange={(e) => setValue(f.key, e.target.value)}
            />
          </label>
        ))}
        {lineLabel && (
          <fieldset className="fn-lines">
            <legend className="fn-note">{lineLabel}</legend>
            {form.lines.map((l, i) => (
              <div key={i} className="fn-line">
                <TextField
                  bare
                  aria-label={`Line ${i + 1} name`}
                  placeholder="Name"
                  value={l.name}
                  onChange={(e) => setLine(i, { name: e.target.value })}
                />
                <TextField
                  bare
                  aria-label={`Line ${i + 1} amount`}
                  placeholder="NOK"
                  inputMode="decimal"
                  value={l.amount}
                  onChange={(e) => setLine(i, { amount: e.target.value })}
                />
                <IconButton
                  icon="trash"
                  label={`Remove ${l.name || `line ${i + 1}`}`}
                  onClick={() => setForm((f) => ({ ...f, lines: f.lines.filter((_, j) => j !== i) }))}
                />
              </div>
            ))}
            <Button
              small
              icon="add"
              onClick={() => setForm((f) => ({ ...f, lines: [...f.lines, { name: '', amount: '' }] }))}
            >
              Add line
            </Button>
          </fieldset>
        )}
        {error && (
          <p className="fn-bad" role="alert">
            {error}
          </p>
        )}
        <div className="fn-actions">
          {remove && (
            <Button small disabled={busy} onClick={() => post(remove)}>
              Remove
            </Button>
          )}
          <Button small onClick={onClose}>
            Cancel
          </Button>
          <Button small variant="primary" type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
