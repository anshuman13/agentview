import { useMemo, useState } from 'react';
import type { McpTool } from '../../../shared/protocol';
import { Checkbox, Button, Select, TextField, Tooltip } from '../ui';
import { share } from './mcpActions';
import { callMcp } from './opsApi';
import { loadErrorText } from '../../../shared/chat/loadError';
import { argsOf, fieldsOf, initialValues, slug, toolId, type Field } from './mcpHelpers';
import { Output } from '../ui/code/codeHighlight';

type Out = { text: string; isError: boolean; args: Record<string, unknown> };

export function RunForm({ server, tool }: { server: string; tool: McpTool }) {
  const fields = useMemo(() => fieldsOf(tool.inputSchema), [tool]);
  const [values, setValues] = useState(() => initialValues(fields));
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [out, setOut] = useState<Out | null>(null);
  const set = (k: string, v: string | boolean) => {
    setValues((o) => ({ ...o, [k]: v }));
    setArmed(false);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    let args: Record<string, unknown>;
    try {
      args = argsOf(fields, values);
    } catch (err) {
      return setError((err as Error).message);
    }
    if (tool.destructive && !armed) return setArmed(true);
    setArmed(false);
    setBusy(true);
    callMcp(server, tool.name, args)
      .then(
        (r) => setOut({ text: r.text, isError: r.isError, args }),
        (err) => setError(loadErrorText(err.message)),
      )
      .finally(() => setBusy(false));
  };
  const lead = (o: Out) =>
    `${toolId(server, tool.name)} run from the MCP tab with ${JSON.stringify(o.args).slice(0, 200)} ${o.isError ? 'failed with' : 'returned'}`;
  const input = (f: Field) => {
    const v = values[f.name];
    const str = typeof v === 'string' ? v : '';
    if (f.kind === 'bool') return <Checkbox checked={!!v} onChange={(e) => set(f.name, e.target.checked)} />;
    if (f.kind === 'enum')
      return (
        <Select bare value={str} onChange={(e) => set(f.name, e.target.value)}>
          {!f.required && <option value="">Not set</option>}
          {(f.options ?? []).map((o) => (
            <option key={JSON.stringify(o)} value={JSON.stringify(o)}>
              {String(o)}
            </option>
          ))}
        </Select>
      );
    if (f.kind === 'long' || f.kind === 'json')
      return (
        <TextField
          bare
          multiline
          value={str}
          rows={f.kind === 'json' ? 3 : 4}
          placeholder={f.kind === 'json' ? 'JSON' : undefined}
          onChange={(e) => set(f.name, e.target.value)}
          spellCheck={false}
        />
      );
    return (
      <TextField
        bare
        type={f.kind === 'text' ? 'text' : 'number'}
        step={f.kind === 'integer' ? 1 : 'any'}
        value={str}
        onChange={(e) => set(f.name, e.target.value)}
        spellCheck={false}
      />
    );
  };
  return (
    <form className="mcp-run" onSubmit={submit}>
      {fields.map((f) => (
        // biome-ignore lint/a11y/noLabelWithoutControl: input(f) renders the control inside the label
        <label key={f.name} className={`mcp-field ${f.kind === 'bool' ? 'bool' : ''}`}>
          {f.kind === 'bool' && input(f)}
          <span className="k">
            <span className="mono">{f.name}</span>
            {f.required && (
              <Tooltip text="Required">
                <span className="req">*</span>
              </Tooltip>
            )}
            <span className="ty mono">{f.kind === 'long' ? 'text' : f.kind}</span>
          </span>
          {f.kind !== 'bool' && input(f)}
          {f.description && <span className="d">{f.description}</span>}
        </label>
      ))}
      {!fields.length && <div className="muted">This tool takes no input.</div>}
      <div className="mcp-run-acts">
        <Button type="submit" variant="primary" small icon={armed ? 'warning' : 'play'} loading={busy}>
          {busy ? 'Running' : armed ? 'Confirm run' : 'Run'}
        </Button>
        {armed && (
          <span className="bad" role="alert">
            This tool can change or delete data. Click again to run it.
          </span>
        )}
        {error && (
          <span className="bad" role="alert">
            {error}
          </span>
        )}
      </div>
      {out && (
        <div className="mcp-run-out">
          <pre className={out.isError ? 'bad' : ''}>{out.text ? <Output text={out.text} /> : '(no output)'}</pre>
          <Button icon="insert" onClick={() => void share(lead(out), out.text, `${slug(server)}-${tool.name}.txt`)}>
            Add to chat
          </Button>
        </div>
      )}
    </form>
  );
}
