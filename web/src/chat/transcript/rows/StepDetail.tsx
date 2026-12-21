import { Fragment, useMemo, useState } from 'react';
import { Code, Output, type Span, Spans, useCodeLines } from '../../../ui/code/codeHighlight';
import { CopyButton, Pressable } from '../../../ui';
import { Icon } from '../../../ui/Icon';
import { command } from '../../../ui/util';
import { newUntitled } from '../../../workspace/editor/tabs/tabStore';
import { editMarks, editPairs, type EditCount } from '../../../../../shared/workspace/edits';
import { shellTokens } from '../../../../../shared/text/shellTokens';
import { lineDiff } from '../../../../../shared/text/lineDiff';
import { denied, type ToolResult, type ToolUse } from './steps';

// A tool call's input and output, the shell and diff views they use, and edit counts: no transcript rows, so the
// timeline, step rows, cards and shells all import them without a cycle.

const MAX_LINES = 200;

// The highlighted line when it still matches the diff's text, else the plain text.
const lineOf = (h: Span[] | undefined, l: string) =>
  h && h.map((s) => s.text).join('') === l ? <Spans key="h" line={h} /> : l;

export function Diff({ a, b, path }: { a: string; b: string; path?: string }) {
  const lines = useMemo(() => lineDiff(a, b), [a, b]);
  const ha = useCodeLines(path, a);
  const hb = useCodeLines(path, b);
  let i = 0,
    j = 0;
  const code = lines.slice(0, MAX_LINES).map(([t, l]) => {
    // A context line moves through both sides.
    if (t === '+') return lineOf(hb?.[j++], l);
    if (t === '-') return lineOf(ha?.[i++], l);
    j++;
    return lineOf(ha?.[i++], l);
  });
  return (
    <pre className="pd-diff">
      {lines.slice(0, MAX_LINES).map(([t], n) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: diff lines are fixed for the given text and hold no state
        <div key={n} className={t === '+' ? 'add' : t === '-' ? 'del' : undefined}>
          {t} {code[n]}
        </div>
      ))}
      {lines.length > MAX_LINES && <div className="pd-cut">{lines.length - MAX_LINES} more lines</div>}
    </pre>
  );
}

export function Detail({ use, result }: { use: ToolUse; result?: ToolResult }) {
  const command = typeof use.input.command === 'string' ? use.input.command : undefined;
  const input = command ?? JSON.stringify(use.input, null, 2);
  const pairs = editPairs(use.name, use.input);
  const path = typeof use.input.file_path === 'string' ? use.input.file_path : undefined;
  if (command) return <BashDetail command={command} result={result} />;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: only stops clicks in the detail from folding the row
    <div className="tr-detail" onClick={(e) => e.stopPropagation()}>
      {pairs ? (
        // biome-ignore lint/suspicious/noArrayIndexKey: a tool call's edit pairs never change
        pairs.map(([a, b], n) => <Diff key={n} a={a} b={b} path={path} />)
      ) : (
        <pre>
          <Code lang="json" text={input} />
        </pre>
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

const HEAD = 3;
const TAIL = 5;

// A shell step as Claude desktop shows it: one dark box with "$ command", the command words bold and wrapped lines
// marked ↪, then under a divider the first and last lines of its output with "N more lines" between them.
function BashDetail({ command, result }: { command: string; result?: ToolResult }) {
  const [all, setAll] = useState(false);
  const text = result?.text.replace(/\n+$/, '') ?? '';
  const lines = text.split('\n');
  const cut = !all && lines.length > HEAD + TAIL + 1;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: only stops clicks in the detail from folding the row
    <div className="tr-detail tr-bash" onClick={(e) => e.stopPropagation()}>
      <pre className="tr-bash-cmd">
        <span className="tr-bash-prompt">$ </span>
        <Shell src={command} />
      </pre>
      {result && (
        <div className={`tr-out${result.isError && !denied(result) ? ' err' : ''}`}>
          {!text ? (
            <pre>(no output)</pre>
          ) : cut ? (
            <>
              <pre>{lines.slice(0, HEAD).join('\n')}</pre>
              <div className="tr-bash-more">
                <Pressable className="tr-bash-expand" onClick={() => setAll(true)}>
                  {lines.length - HEAD - TAIL} more lines
                  <Icon name="chevron-down" small />
                </Pressable>
                <span className="tr-bash-rule" />
                <Pressable className="tr-bash-open" onClick={() => openOutput(text)}>
                  Open in editor
                </Pressable>
              </div>
              <pre>{lines.slice(-TAIL).join('\n')}</pre>
            </>
          ) : (
            <pre>
              <Output text={text} />
            </pre>
          )}
          {text && <CopyButton text={result.text} label="Copy output" className="tr-out-copy" />}
        </div>
      )}
    </div>
  );
}

// A step's whole output in a new untitled editor tab.
function openOutput(text: string) {
  newUntitled(text);
  command('tab:code');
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
