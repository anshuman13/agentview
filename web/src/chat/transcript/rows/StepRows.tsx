import { Fragment, useMemo, useState } from 'react';
import { Code, Output, type Span, Spans, useCodeLines } from '../../../ui/code/codeHighlight';
import { setUi } from '../../../app/store';
import { stopTask } from '../../chatActions';
import { Icon } from '../../../ui/Icon';
import { Markdown } from '../../Chat';
import { CopyPathItems } from '../../../workspace/files/CopyPathItems';
import { FileIcon } from '../../../workspace/files/FileIcon';
import { Diff } from '../../cards/Pending';
import { editPairs } from '../../../../../shared/workspace/edits';
import { shellTokens } from '../../../../../shared/text/shellTokens';
import { LinkAction, TranscriptBox } from './Box';
import { Badge, CopyButton, Tooltip } from '../../../ui';
import { agentSummary } from '../../../sessions/agents';
import {
  denied,
  duration,
  exploreLabel,
  firstLine,
  foldOpen,
  relPath,
  stepLabel,
  stepTone,
  type Item,
  type StepItem,
  type ToolResult,
  type ToolUse,
} from './steps';
import { clickOnKey, plural } from '../../../ui/util';
import { editMarks, type EditCount } from '../../../../../shared/workspace/edits';
import { useCan } from '../../useCan';
import { Row } from '../Transcript';
import { chatTranscriptViewNow } from '../transcriptView';

export function Explored({ id, run, cwd }: { id: string; run: StepItem[]; cwd: string }) {
  return (
    <TranscriptBox
      id={`explore:${id}`}
      title={`Explored ${exploreLabel(run)}`}
      defaultOpen={foldOpen(chatTranscriptViewNow(), 'step')}
    >
      <div className="tr-explored">
        {run.map((s) => (
          <Row key={s.id} it={s} cwd={cwd} />
        ))}
      </div>
    </TranscriptBox>
  );
}

const STEP_ICONS = {
  read: 'eye',
  edit: 'edit',
  run: 'terminal',
  web: 'globe',
  mcp: 'plug',
  agent: 'sparkle',
  other: 'tools',
} as const;

export function Step({
  use,
  result,
  cwd,
  settled,
}: {
  use: ToolUse;
  result?: ToolResult;
  cwd: string;
  settled?: boolean;
}) {
  const [open, setOpen] = useState(() => foldOpen(chatTranscriptViewNow(), 'step'));
  const { verb, object, mono, cmd, url, note } = stepLabel(use.name, use.input, cwd, result);
  const state = !result
    ? settled
      ? 'idle'
      : 'pending'
    : note
      ? 'ok'
      : denied(result)
        ? 'denied'
        : result.isError
          ? 'err'
          : 'ok';
  const dur = result ? duration(result.at - use.at) : '';
  const tone = stepTone(use.name);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: the row click mirrors the focusable tr-text button, which takes Enter and Space
    <div className={`tr-step tr-act t-${tone} ${state} ${open ? 'open' : ''}`} onClick={() => setOpen((v) => !v)}>
      <span className="tr-mark">
        {state === 'pending' ? <Icon name="loading" small spin /> : <Icon name={STEP_ICONS[tone]} small />}
      </span>
      <Tooltip text={object}>
        <span className="tr-text" role="button" tabIndex={0} aria-expanded={open} onKeyDown={clickOnKey}>
          {verb && <span className="tr-verb">{verb} </span>}
          {url ? (
            <a className="tr-obj" href={url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
              {object}
            </a>
          ) : (
            <span className={`tr-obj ${mono ? 'mono' : ''}`}>{object}</span>
          )}
        </span>
      </Tooltip>
      {note ? <span className="tr-note">{note}</span> : <span className="tr-dur">{dur}</span>}
      <span className="tr-chev">
        <Icon name={open ? 'chevron-down' : 'chevron-right'} small />
      </span>
      {cmd && !open && (
        <Tooltip text={cmd}>
          <span className="tr-cmd">
            <span className="sh-prompt">$ </span>
            <Shell src={cmd.replace(/\s*\n\s*/g, '\n')} oneLine />
          </span>
        </Tooltip>
      )}
      {state === 'err' && !open && <span className="tr-err">{firstLine(result?.text ?? '') || 'Failed'}</span>}
      {state === 'denied' && !open && <span className="tr-err">Denied</span>}
      {open && <Detail use={use} result={result} />}
    </div>
  );
}

export function Detail({ use, result }: { use: ToolUse; result?: ToolResult }) {
  const command = typeof use.input.command === 'string' ? use.input.command : undefined;
  const input = command ?? JSON.stringify(use.input, null, 2);
  const pairs = editPairs(use.name, use.input);
  const path = typeof use.input.file_path === 'string' ? use.input.file_path : undefined;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: only stops clicks in the detail from folding the row
    <div className="tr-detail" onClick={(e) => e.stopPropagation()}>
      {pairs ? (
        // biome-ignore lint/suspicious/noArrayIndexKey: a tool call's edit pairs never change
        pairs.map(([a, b], n) => <Diff key={n} a={a} b={b} path={path} />)
      ) : (
        <pre>{command ? <Shell src={command} /> : <Code lang="json" text={input} />}</pre>
      )}
      {result && (
        <div className="tr-out">
          <pre className={result.isError && !denied(result) ? 'err' : ''}>
            {use.name === 'Read' && !result.isError && result.text ? (
              <ReadOut path={path} text={result.text} />
            ) : result.text ? (
              <Output text={result.text} />
            ) : (
              '(no output)'
            )}
          </pre>
          {result.text && <CopyButton text={result.text} label="Copy output" className="tr-out-copy" />}
        </div>
      )}
    </div>
  );
}

const codeOr = (line: Span[] | undefined, text: string) => (line ? <Spans line={line} /> : text);

// Read output is "N<tab>line" per line; the numbers go muted and the code gets its file's colours.
function ReadOut({ path, text }: { path?: string; text: string }) {
  const rows = useMemo(() => text.split('\n').map((l) => /^(\s*\d+(?:\t|→))(.*)$/.exec(l) ?? l), [text]);
  const code = useMemo(() => rows.flatMap((m) => (typeof m === 'string' ? [] : [m[2]])).join('\n'), [rows]);
  const lines = useCodeLines(path, code);
  let k = 0;
  // Each numbered row takes the next highlighted line, whether or not it has one.
  const next = () => lines?.[k++];
  return (
    <>
      {rows.map((m, n) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: output lines are fixed text with no state
        <Fragment key={n}>
          {n > 0 && '\n'}
          {typeof m === 'string' ? (
            m
          ) : (
            <>
              <span className="tr-ln">{m[1]}</span>
              {codeOr(next(), m[2])}
            </>
          )}
        </Fragment>
      ))}
    </>
  );
}

export function Shell({ src, oneLine }: { src: string; oneLine?: boolean }) {
  return (
    <>
      {shellTokens(src).map((t, n) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: shell tokens are fixed text with no state
        <span key={n} className={`sh-${t.kind}`}>
          {oneLine ? t.text.replace(/\n/g, ' ⏎ ') : t.text}
        </span>
      ))}
    </>
  );
}

// "+12 −3" in the diff colours, each part left out when 0.
export function EditMarks({ count }: { count: EditCount }) {
  const { add, del } = editMarks(count);
  if (!add && !del) return null;
  return (
    <span className="tr-count">
      {add && <span className="add">{add}</span>}
      {add && del && ' '}
      {del && <span className="del">{del}</span>}
    </span>
  );
}

export function FileCard({ it, cwd }: { it: Extract<Item, { kind: 'file' }>; cwd: string }) {
  const rel = relPath(it.path, cwd);
  const cut = rel.lastIndexOf('/');
  const name = rel.slice(cut + 1);
  const open = () => setUi({ openFile: rel, follow: false });
  return (
    <TranscriptBox
      id={`file:${it.id}`}
      className={it.denied ? 'denied' : it.error ? 'err' : undefined}
      icon={<FileIcon name={name} />}
      title={name}
      meta={
        it.error ? (
          <span className="tr-err">{it.error}</span>
        ) : (
          <>
            {cut >= 0 && <span className="tr-dir">{rel.slice(0, cut + 1)} </span>}
            <EditMarks count={it.count} />
          </>
        )
      }
      action={<LinkAction label="Open" onClick={open} />}
      onOpen={it.error ? open : undefined}
      menu={<CopyPathItems path={it.path} cwd={cwd} />}
    >
      <div className="tr-diffs">
        {it.uses
          .flatMap((u) => editPairs(u.name, u.input) ?? [])
          .map(([a, b], n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a file's edits only grow at the end
            <Diff key={n} a={a} b={b} path={it.path} />
          ))}
      </div>
    </TranscriptBox>
  );
}

export function AgentRow({ it, cwd }: { it: Extract<Item, { kind: 'agent' }>; cwd: string }) {
  const { use, result, steps, running } = it;
  const canStop = useCan('stopTask');
  const desc = typeof use.input.description === 'string' && use.input.description ? use.input.description : 'Sub-agent';
  const type = typeof use.input.subagent_type === 'string' ? use.input.subagent_type : '';
  const dur = result && !running ? duration(result.at - use.at) : '';
  const badge = running ? (
    <Badge status="running" />
  ) : result?.stopped ? (
    <Badge status="skipped" reason="Stopped" />
  ) : denied(result) ? (
    <Badge status="skipped" reason="Denied" />
  ) : result?.isError ? (
    <Badge status="failed" />
  ) : (
    <Badge status="done" />
  );
  return (
    <TranscriptBox
      id={`agent:${use.id}`}
      className={running ? 'running' : undefined}
      title={desc}
      meta={[type, dur, steps.length > 0 && plural(steps.length, 'step')].filter(Boolean).join(' · ')}
      state={badge}
      icon={<Icon name="sparkle" />}
      action={
        running && canStop ? (
          <LinkAction label="Stop" title="Stop this agent" onClick={() => stopTask(use.id)} />
        ) : undefined
      }
      summary={agentSummary(it)}
    >
      {steps.length > 0 && (
        <div className="tr-sub">
          {steps.map((s) => (
            <Row key={s.id} it={s} cwd={cwd} settled={!running} />
          ))}
        </div>
      )}
      {result && !running && (
        <div className="tr-report">
          <Markdown text={result.text || '(no output)'} id={it.id} />
        </div>
      )}
    </TranscriptBox>
  );
}
