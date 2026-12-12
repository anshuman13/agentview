import { isolateHistory } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import type { GraphCommit, HistoryEntry } from '../../../../../shared/protocol';
import { createStore } from '../../../ui/hooks/createStore';
import { fetchFileLog, fetchRevFile } from '../../graph/gitApi';
import { editorStatus } from '../commands';
import { formatTarget } from '../save/format';
import { deleteHistoryEntry, fetchHistory, fetchHistoryText, postAgentEdit } from './historyApi';

// One Timeline row: a Local History snapshot or a git commit that touched the file.
export type TimelineItem = { id: string; at: number; source: 'save' | 'agent' | 'git'; label: string };

const KIND_LABEL = { save: 'Saved', agent: 'Agent edit' } as const;

// Snapshots and commits mixed, newest first.
export function timelineItems(entries: HistoryEntry[], commits: Pick<GraphCommit, 'hash' | 'subject' | 'at'>[]) {
  const items: TimelineItem[] = [
    ...entries.map((e) => ({ id: e.id, at: e.at, source: e.kind, label: KIND_LABEL[e.kind] })),
    ...commits.map((c) => ({ id: c.hash, at: c.at, source: 'git' as const, label: c.subject })),
  ];
  return items.sort((a, b) => b.at - a.at);
}

// Bumped after a snapshot is kept or deleted, so the Timeline reads its list again.
export const historyBump = createStore(0);
const bump = () => historyBump.set(historyBump.get() + 1);

export async function loadTimeline(path: string, chat?: string) {
  const [entries, commits] = await Promise.all([
    fetchHistory(path, chat).catch(() => []),
    fetchFileLog(path, undefined, 0, 50).then(
      (r) => r.commits,
      () => [],
    ),
  ]);
  return timelineItems(entries, commits);
}

export const itemText = async (path: string, item: TimelineItem, chat?: string) =>
  item.source === 'git' ? (await fetchRevFile(item.id, path)).content : await fetchHistoryText(path, item.id, chat);

export async function deleteEntry(path: string, id: string, chat?: string) {
  await deleteHistoryEntry(path, id, chat);
  bump();
}

// An agent write seen by the editor: the text it replaced.
export function keepAgentEdit(path: string, text: string, chat?: string) {
  postAgentEdit(path, text, chat).then(bump, () => undefined);
}

// The compare view of the shown file: the entry's text on the left, the current text on the right.
export const historyCompare = createStore<{ path: string; id: string; label: string; text: string } | null>(null);

const editableView = (path: string): EditorView | null => {
  const view = editorStatus.get()?.view;
  return view && !view.state.readOnly && view.state.facet(formatTarget)?.path === path ? view : null;
};

// Restore Contents: the whole text replaced in one undo step, so the file turns dirty; a shown compare closes first.
export async function restoreText(path: string, text: string) {
  if (historyCompare.get()?.path === path) historyCompare.set(null);
  let view = editableView(path);
  for (let i = 0; !view && i < 40; i++) {
    await new Promise((r) => setTimeout(r, 50));
    view = editableView(path);
  }
  if (!view) return false;
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    userEvent: 'input.restore',
    annotations: isolateHistory.of('full'),
  });
  view.focus();
  return true;
}
