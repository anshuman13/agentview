import { Fragment, useEffect, useState } from 'react';
import { classHighlighter, highlightCode } from '@lezer/highlight';
import type { Parser } from '@lezer/common';
import { LanguageSupport, StreamLanguage, type StreamParser } from '@codemirror/language';
import { shellTokens } from '../../../../shared/text/shellTokens';
import { codeLang } from '../../../../shared/text/codeLangs';
import { diffKinds, isUnifiedDiff } from '../../../../shared/text/diffLines';

export type Span = { text: string; cls: string };

const legacy = (mode: StreamParser<unknown>) => new LanguageSupport(StreamLanguage.define(mode));

async function load(id: string): Promise<LanguageSupport | null> {
  switch (id) {
    case 'ts':
    case 'tsx':
    case 'js':
    case 'jsx':
      return (await import('@codemirror/lang-javascript')).javascript({
        typescript: id.startsWith('t'),
        jsx: id.endsWith('x'),
      });
    case 'py':
      return (await import('@codemirror/lang-python')).python();
    case 'json':
      return (await import('@codemirror/lang-json')).json();
    case 'html':
      return (await import('@codemirror/lang-html')).html();
    case 'xml':
      return (await import('@codemirror/lang-xml')).xml();
    case 'css':
      return (await import('@codemirror/lang-css')).css();
    case 'scss':
      return (await import('@codemirror/lang-sass')).sass();
    case 'md':
      return (await import('@codemirror/lang-markdown')).markdown();
    case 'yaml':
      return (await import('@codemirror/lang-yaml')).yaml();
    case 'sql':
      return (await import('@codemirror/lang-sql')).sql();
    case 'rs':
      return (await import('@codemirror/lang-rust')).rust();
    case 'go':
      return (await import('@codemirror/lang-go')).go();
    case 'java':
      return (await import('@codemirror/lang-java')).java();
    case 'c':
    case 'cpp':
      return (await import('@codemirror/lang-cpp')).cpp();
    case 'php':
      return (await import('@codemirror/lang-php')).php({ plain: true });
    case 'kt':
      return legacy((await import('@codemirror/legacy-modes/mode/clike')).kotlin);
    case 'cs':
      return legacy((await import('@codemirror/legacy-modes/mode/clike')).csharp);
    case 'swift':
      return legacy((await import('@codemirror/legacy-modes/mode/swift')).swift);
    case 'rb':
      return legacy((await import('@codemirror/legacy-modes/mode/ruby')).ruby);
    case 'toml':
      return legacy((await import('@codemirror/legacy-modes/mode/toml')).toml);
    case 'sh':
    case 'makefile':
      return legacy((await import('@codemirror/legacy-modes/mode/shell')).shell);
    case 'dockerfile':
      return legacy((await import('@codemirror/legacy-modes/mode/dockerfile')).dockerFile);
    case 'diff':
      return legacy((await import('@codemirror/legacy-modes/mode/diff')).diff);
    case 'ini':
    case 'env':
      return legacy((await import('@codemirror/legacy-modes/mode/properties')).properties);
    default:
      return null;
  }
}

const languages = new Map<string, Promise<LanguageSupport | null>>();

// The CodeMirror language for a fence tag or file path, loaded once per language id; null when there is none.
export function languageFor(tagOrPath: string): Promise<LanguageSupport | null> {
  const id = codeLang(tagOrPath);
  if (!id) return Promise.resolve(null);
  if (!languages.has(id))
    languages.set(
      id,
      load(id).catch(() => null),
    );
  return languages.get(id)!;
}

export const parserFor = (tagOrPath: string): Promise<Parser | null> =>
  languageFor(tagOrPath).then((l) => l?.language.parser ?? null);

// The design-token kind of a tok-* class list, matching the rules in base.css and Syn in Android Highlight.kt.
export type Kind =
  | 'keyword'
  | 'string'
  | 'operator'
  | 'number'
  | 'comment'
  | 'type'
  | 'property'
  | 'definition'
  | 'invalid';
const KINDS: [Kind, string[]][] = [
  ['keyword', ['keyword']],
  ['string', ['string', 'inserted']],
  ['operator', ['string2', 'operator', 'url', 'link']],
  ['number', ['number', 'bool', 'atom', 'literal']],
  ['comment', ['comment', 'meta']],
  ['type', ['typeName', 'className', 'namespace', 'variableName2']],
  ['property', ['propertyName', 'heading', 'deleted']],
  ['definition', ['definition', 'labelName', 'macroName']],
  ['invalid', ['invalid']],
];
export function kindOf(cls: string): Kind | null {
  const names = cls.split(' ').map((c) => c.replace(/^tok-/, ''));
  let found: Kind | null = null;
  for (const [kind, tags] of KINDS) if (tags.some((t) => names.includes(t))) found = kind;
  return found;
}

// Longer text stays plain everywhere but the editor; Android uses the same limit.
export const HIGHLIGHT_MAX = 100_000;

// The code split into lines of classed spans; an empty cls is plain text.
export function highlightLines(code: string, parser: Parser): Span[][] {
  if (code.length > HIGHLIGHT_MAX) return code.split('\n').map((text) => (text ? [{ text, cls: '' }] : []));
  const lines: Span[][] = [[]];
  highlightCode(
    code,
    parser.parse(code),
    classHighlighter,
    (text, cls) => lines[lines.length - 1].push({ text, cls }),
    () => lines.push([]),
  );
  return lines;
}

const DIFF_CLS = { add: 'tok-inserted', del: 'tok-deleted', meta: 'tok-meta', plain: '' };

// A unified diff's lines: added, removed and header lines in their colours.
export function diffLines(text: string): Span[][] {
  const kinds = diffKinds(text);
  return text.split('\n').map((t, n) => (t ? [{ text: t, cls: DIFF_CLS[kinds[n]] }] : []));
}

// Highlighted lines of text in the language of path, or null until the parser loads or when there is none.
export function useCodeLines(path: string | undefined, text: string): Span[][] | null {
  const [out, setOut] = useState<{ text: string; lines: Span[][] } | null>(null);
  useEffect(() => {
    if (!path || !text || text.length > HIGHLIGHT_MAX) return setOut(null);
    let live = true;
    parserFor(path).then((p) => live && setOut(p ? { text, lines: highlightLines(text, p) } : null));
    return () => {
      live = false;
    };
  }, [path, text]);
  return out?.text === text ? out.lines : null;
}

export function Spans({ line }: { line: Span[] }) {
  return (
    <>
      {line.map((s, n) =>
        s.cls ? (
          <span key={n} className={s.cls}>
            {s.text}
          </span>
        ) : (
          s.text
        ),
      )}
    </>
  );
}

const joined = (lines: Span[][]) => lines.flatMap((l, n) => (n ? [{ text: '\n', cls: '' }, ...l] : l));

function fill(el: HTMLElement, parts: { text: string; cls: string }[]) {
  const out = document.createDocumentFragment();
  for (const { text, cls } of parts) {
    if (!cls) out.append(text);
    else {
      const span = document.createElement('span');
      span.className = cls;
      span.textContent = text;
      out.append(span);
    }
  }
  el.replaceChildren(out);
}

function Lines({ lines }: { lines: Span[][] }) {
  return (
    <>
      {lines.map((l, n) => (
        <Fragment key={n}>
          {n > 0 && '\n'}
          <Spans line={l} />
        </Fragment>
      ))}
    </>
  );
}

// Text in a language's colours once its parser loads, plain until then.
export function Code({ lang, text }: { lang: string; text: string }) {
  const lines = useCodeLines(lang, text);
  return lines ? <Lines lines={lines} /> : <>{text}</>;
}

// Tool output that starts like JSON gets the JSON colours and a unified diff the diff colours; very long output stays plain.
export function Output({ text }: { text: string }) {
  if (text.length > HIGHLIGHT_MAX) return <>{text}</>;
  if (isUnifiedDiff(text)) return <Lines lines={diffLines(text)} />;
  return /^\s*[[{]/.test(text) ? <Code lang="json" text={text} /> : <>{text}</>;
}

// Colours every code[data-lang] under root: shell at once in the Bash step colours, diffs at once, other languages once
// their parser loads. Returns a cancel for the parsers still loading.
export function highlightCodeIn(root: HTMLElement): () => void {
  let live = true;
  for (const code of root.querySelectorAll<HTMLElement>('code[data-lang]')) {
    const lang = codeLang(code.dataset.lang!);
    const src = code.textContent ?? '';
    if (!lang || src.length > HIGHLIGHT_MAX) continue;
    if (lang === 'sh')
      fill(
        code,
        shellTokens(src).map((t) => ({ text: t.text, cls: `sh-${t.kind}` })),
      );
    else if (lang === 'diff') fill(code, joined(diffLines(src)));
    else parserFor(lang).then((p) => live && p && code.isConnected && fill(code, joined(highlightLines(src, p))));
  }
  return () => {
    live = false;
  };
}
