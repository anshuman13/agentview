import { useEffect, useState } from 'react';
import { classHighlighter, highlightCode } from '@lezer/highlight';
import type { Parser } from '@lezer/common';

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
