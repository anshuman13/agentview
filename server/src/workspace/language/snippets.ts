import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { ProjectSnippet } from '../../../../shared/protocol.js';
import { readJsonc } from './tsserver.js';

const strings = (v: unknown): string[] =>
  typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];

// One entry of a .code-snippets file, or null without a prefix or body.
function toSnippet(name: string, raw: unknown): ProjectSnippet | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const prefix = strings(s.prefix);
  if (!prefix.length || s.body === undefined) return null;
  const scope =
    typeof s.scope === 'string'
      ? s.scope
          .split(',')
          .map((l) => l.trim())
          .filter(Boolean)
      : [];
  return {
    name,
    prefix,
    body: strings(s.body).join('\n'),
    ...(scope.length && { scope }),
    ...(typeof s.description === 'string' && { description: s.description }),
  };
}

// The snippets of the project's .vscode/*.code-snippets files: prefix a string or a list, body a string or lines,
// scope a comma list of language ids (all languages when missing).
export function projectSnippets(root: string): { snippets: ProjectSnippet[] } {
  const dir = path.join(root, '.vscode');
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.code-snippets'));
  } catch {
    return { snippets: [] };
  }
  const snippets = files
    .sort()
    .flatMap((file) => Object.entries(readJsonc(path.join(dir, file))).map(([name, raw]) => toSnippet(name, raw)));
  return { snippets: snippets.filter((s) => s !== null) };
}
