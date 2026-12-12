import type { GraphPage } from '../../../../shared/protocol';

// Subjects ArrowUp recalls in the commit box: commits by HEAD's author on the graph page, HEAD first, stashes left out.
export function recallSubjects(page: GraphPage | null | undefined, head: string | undefined) {
  const commits = page?.commits ?? [];
  const own = commits.find((c) => c.hash === head);
  if (!own) return [];
  const mine = commits.filter((c) => c.email === own.email && !c.refs.some((r) => r.kind === 'stash'));
  return [...new Set([own, ...mine].map((c) => c.subject))];
}

// One ArrowUp (older) or ArrowDown (newer) step through `list` from `index` (-1: not recalling); past the newest
// the box clears. Null when there is nothing to step to.
export function recallStep(list: string[], index: number, older: boolean) {
  const next = older ? index + 1 : index - 1;
  if (next >= list.length || next < -1 || (next === -1 && index === -1)) return null;
  return { index: next, text: next === -1 ? '' : list[next] };
}
