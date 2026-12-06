import { rowKey, type ItemRow } from './data/sync';
import type { List } from './view';

export type PageList = Exclude<List, 'today' | 'tasks'>;

export type AssistantPage =
  | { kind: 'locked' }
  | { kind: 'editor'; row: ItemRow }
  | { kind: 'tag'; tag: string }
  | { kind: 'page'; list: PageList }
  | { kind: 'list'; list: 'today' | 'tasks' };

// An item moved to the other profile keeps its id, so the open task follows it.
export function openTask(list: List, open: string | null, items: ItemRow[]): ItemRow | undefined {
  if (list !== 'tasks' || !open) return undefined;
  const id = open.slice(open.indexOf(':') + 1);
  return items.find((r) => rowKey(r) === open && !r.deleted) ?? items.find((r) => r.id === id && !r.deleted);
}

export function assistantPage(
  ready: boolean,
  list: List,
  open: string | null,
  tag: string | null,
  items: ItemRow[],
): AssistantPage {
  if (!ready) return { kind: 'locked' };
  const row = openTask(list, open, items);
  if (row) return { kind: 'editor', row };
  if (list === 'tasks' && tag) return { kind: 'tag', tag };
  if (list !== 'today' && list !== 'tasks') return { kind: 'page', list };
  return { kind: 'list', list };
}
