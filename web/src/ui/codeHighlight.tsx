import { Fragment, useEffect, useState } from 'react';
import { classHighlighter, highlightCode } from '@lezer/highlight';
import type { Parser } from '@lezer/common';
import { shellTokens } from '../../../shared/shellTokens';

export type Span = { text: string; cls: string };

const parsers = new Map<string, Promise<Parser | null>>();

async function loadParser(l: string): Promise<Parser | null> {
  if (['ts', 'tsx', 'mts', 'cts', 'typescript', 'js', 'jsx', 'mjs', 'cjs', 'javascript'].includes(l)) return (await import('@codemirror/lang-javascript')).javascript({ typescript: l.startsWith('t') || l === 'mts' || l === 'cts', jsx: l.endsWith('x') }).language.parser;
  if (l === 'py' || l === 'python') return (await import('@codemirror/lang-python')).python().language.parser;
  if (l === 'json' || l === 'jsonc') return (await import('@codemirror/lang-json')).json().language.parser;
  if (['html', 'xml', 'svg', 'vue'].includes(l)) return (await import('@codemirror/lang-html')).html().language.parser;
  if (l === 'css' || l === 'scss') return (await import('@codemirror/lang-css')).css().language.parser;
  if (l === 'md' || l === 'markdown') return (await import('@codemirror/lang-markdown')).markdown().language.parser;
  return null;
}

export function parserFor(lang: string) {
  const l = lang.toLowerCase();
  if (!parsers.has(l)) parsers.set(l, loadParser(l).catch(() => null));
  return parsers.get(l)!;
}

export const langOf = (path: string) => /\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase() ?? '';

// The code split into lines of classed spans; an empty cls is plain text.
export function highlightLines(code: string, parser: Parser): Span[][] {
  const lines: Span[][] = [[]];
  highlightCode(code, parser.parse(code), classHighlighter, (text, cls) => lines[lines.length - 1].push({ text, cls }), () => lines.push([]));
  return lines;
}

// Highlighted lines of text in the language of path, or null until the parser loads or when there is none.
export function useCodeLines(path: string | undefined, text: string): Span[][] | null {
  const [out, setOut] = useState<{ text: string; lines: Span[][] } | null>(null);
  useEffect(() => {
    const lang = path ? langOf(path) : '';
    if (!lang || !text) return setOut(null);
    let live = true;
    parserFor(lang).then((p) => live && setOut(p ? { text, lines: highlightLines(text, p) } : null));
    return () => {
      live = false;
    };
  }, [path, text]);
  return out?.text === text ? out.lines : null;
}

export function Spans({ line }: { line: Span[] }) {
  return <>{line.map((s, n) => (s.cls ? <span key={n} className={s.cls}>{s.text}</span> : s.text))}</>;
}

const SHELL = new Set(['sh', 'bash', 'zsh', 'shell']);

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

// Text in a language's colours once its parser loads, plain until then.
export function Code({ lang, text }: { lang: string; text: string }) {
  const lines = useCodeLines(`x.${lang}`, text);
  return lines ? <>{lines.map((l, n) => <Fragment key={n}>{n > 0 && '\n'}<Spans line={l} /></Fragment>)}</> : <>{text}</>;
}

// Tool output that starts like JSON gets the JSON colours; very long output stays plain.
export function Output({ text }: { text: string }) {
  return text.length < 100_000 && /^\s*[[{]/.test(text) ? <Code lang="json" text={text} /> : <>{text}</>;
}

// Colours every code[data-lang] under root: shell at once in the Bash step colours, other languages once their parser
// loads. Returns a cancel for the parsers still loading.
export function highlightCodeIn(root: HTMLElement): () => void {
  let live = true;
  for (const code of root.querySelectorAll<HTMLElement>('code[data-lang]')) {
    const lang = code.dataset.lang!.toLowerCase();
    const src = code.textContent ?? '';
    if (SHELL.has(lang)) fill(code, shellTokens(src).map((t) => ({ text: t.text, cls: `sh-${t.kind}` })));
    else parserFor(lang).then((p) => live && p && code.isConnected && fill(code, highlightLines(src, p).flatMap((l, n) => (n ? [{ text: '\n', cls: '' }, ...l] : l))));
  }
  return () => {
    live = false;
  };
}
