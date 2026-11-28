import { useEffect, useRef, useState } from 'react';
import { loadErrorText } from '../../../shared/loadError';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { useFileDrop } from '../ui/useFileDrop';
import { cx } from '../ui/util';
import { showSnack } from '../codex/view';
import { uploadStatement } from './financeApi';

export const statementFiles = (files: File[]) => files.filter((f) => /\.csv$/i.test(f.name) || f.type === 'text/csv');
export const STATEMENT_DROP = { accept: statementFiles, onRefused: () => showSnack('Only IB activity statement CSV files can be uploaded') };

type Result = { name: string; text: string; ok?: boolean };

const errText = (e: unknown) => loadErrorText(e instanceof Error ? e.message : String(e));

// Uploads IB activity statement CSVs one by one and lists what each added; `files` starts with a page drop.
export function UploadSheet({ files, onClose, onUploaded }: { files?: File[]; onClose: () => void; onUploaded: () => void }) {
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const upload = async (picked: File[]) => {
    if (!picked.length) return;
    setBusy(true);
    for (const f of picked) {
      setResults((r) => [...r, { name: f.name, text: 'Uploading…' }]);
      const done = await uploadStatement(f, f.name).then((r) => ({ text: r.message, ok: true }), (e) => ({ text: errText(e), ok: false }));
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
    <Sheet label="Upload statement" onClose={onClose} className="ui-motion">
      <h2 className="fn-sheet-title">Upload statement</h2>
      <div className={cx('fn-upload', drop.over && 'fn-drop')} {...drop.props}>
        <p className="fn-note">An IB activity statement CSV adds history older than the daily sync returns: dividends, fees and old trades. Rows already saved are skipped.</p>
        <input ref={picker} hidden type="file" multiple accept=".csv,text/csv" onChange={(e) => { void upload(statementFiles([...(e.target.files ?? [])])); e.target.value = ''; }} />
        <Button size="sm" icon="cloud-upload" disabled={busy} onClick={() => picker.current?.click()}>{busy ? 'Uploading…' : 'Choose CSV file'}</Button>
        <span className="fn-note">or drop it here</span>
        {results.length > 0 && (
          <ul className="fn-results" aria-live="polite">
            {results.map((r, i) => (
              <li key={i} className={cx(r.ok === false && 'fn-bad')}>
                <Icon name={r.ok === undefined ? 'loading' : r.ok ? 'check' : 'error'} spin={r.ok === undefined} />
                <span><span className="fn-file">{r.name}</span>: {r.text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="fn-actions">
        <Button size="sm" variant="filled" onClick={onClose}>{results.length && !busy ? 'Done' : 'Close'}</Button>
      </div>
    </Sheet>
  );
}
