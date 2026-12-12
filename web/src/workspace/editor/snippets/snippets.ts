import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  snippet,
} from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { ProjectSnippet } from '../../../../../shared/protocol';
import { api } from '../../../app/store';
import { apiUrl } from '../../../app/api';
import { createStore } from '../../../ui/hooks/createStore';
import { addEditorCommands } from '../commands';
import { formatTarget } from '../save/format';
import type { FileTarget } from '../ts/tsApi';
import { cmTemplate, snippetsFor } from './snippetBody';

const TTL = 10_000;
const cache = new Map<string, { at: number; list: Promise<ProjectSnippet[]> }>();

// The project's .vscode/*.code-snippets through GET /api/snippets, read again after 10 s.
function projectSnippets(chat?: string): Promise<ProjectSnippet[]> {
  const url = chat ? apiUrl(`/api/snippets?chat=${encodeURIComponent(chat)}`) : api('/api/snippets');
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL) return hit.list;
  const list = fetch(url)
    .then((r) => (r.ok ? (r.json() as Promise<{ snippets: ProjectSnippet[] }>) : { snippets: [] }))
    .then((r) => r.snippets ?? [])
    .catch(() => []);
  cache.set(url, { at: Date.now(), list });
  return list;
}

export const fileSnippets = async (target: FileTarget) => snippetsFor(target.path, await projectSnippets(target.chat));

function variables(view: EditorView, path: string): Record<string, string> {
  const file = path.split('/').pop() ?? '';
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  const { from, to } = view.state.selection.main;
  return {
    TM_FILENAME: file,
    TM_FILENAME_BASE: file.replace(/\.[^.]*$/, ''),
    TM_DIRECTORY: path.split('/').slice(0, -1).join('/'),
    TM_FILEPATH: path,
    TM_SELECTED_TEXT: view.state.sliceDoc(from, to),
    CURRENT_YEAR: String(now.getFullYear()),
    CURRENT_MONTH: two(now.getMonth() + 1),
    CURRENT_DATE: two(now.getDate()),
  };
}

// Inserts a VS Code snippet body over from..to; Tab and Shift+Tab step through its fields, Esc leaves.
export function applySnippet(view: EditorView, body: string, from: number, to: number, completion?: Completion) {
  const path = view.state.facet(formatTarget)?.path ?? '';
  snippet(cmTemplate(body, variables(view, path)))(view, completion ?? { label: '' }, from, to);
}

const WORD = /[\w$-]+$/;

// The file's snippets by prefix, as the typed word grows or on Ctrl+Space.
export async function snippetSource(ctx: CompletionContext): Promise<CompletionResult | null> {
  const typed = ctx.matchBefore(WORD);
  const target = ctx.state.facet(formatTarget);
  if ((!typed && !ctx.explicit) || !target) return null;
  const list = await fileSnippets(target);
  if (ctx.aborted || !list.length) return null;
  return {
    from: typed?.from ?? ctx.pos,
    validFor: /^[\w$-]*$/,
    options: list.flatMap((s) =>
      s.prefix.map((label) => ({
        label,
        detail: s.description ?? s.name,
        type: 'snippet',
        boost: -1,
        apply: (view: EditorView, c: Completion, from: number, to: number) => applySnippet(view, s.body, from, to, c),
      })),
    ),
  };
}

// For files without tsserver; TS files list snippetSource next to tsCompletions (tsClient.ts).
export const snippetCompletions = [
  EditorState.languageData.of(() => [{ autocomplete: snippetSource }]),
  autocompletion(),
];

// Snippets: Insert Snippet's open quick pick, for this view.
export const snippetPick = createStore<EditorView | null>(null);

addEditorCommands([
  {
    id: 'editor:insertSnippet',
    label: 'Snippets: Insert Snippet',
    key: '',
    run: (view) => {
      snippetPick.set(view);
      return true;
    },
  },
]);
