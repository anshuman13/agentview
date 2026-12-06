import type { SavedSession } from '../protocol';
import { matcher, queryWords } from '../text/match';

// A chat matches when every word of the query is, ignoring case, in its title, repo name, or the title, first prompt, summary or branch of its saved copy. shared/fixtures/chat-search.json holds the cases.
export function chatMatches(
  query: string,
  title: string,
  saved: Pick<SavedSession, 'title' | 'firstPrompt' | 'summary' | 'gitBranch'> | null | undefined,
  repo: string | null | undefined,
): boolean {
  return matcher(queryWords(query))(title, saved?.title, saved?.firstPrompt, saved?.summary, saved?.gitBranch, repo);
}

// The Bin chats a Sessions search finds by title or repo, all of them while the query is empty; shared/fixtures/bin-search.json holds the cases.
export function binMatches<T extends { title: string; cwd: string }>(
  query: string,
  bin: T[],
  repo: (b: T) => string | null | undefined,
): T[] {
  return queryWords(query).length ? bin.filter((b) => chatMatches(query, b.title, null, repo(b))) : bin;
}

// The row that folds the Bin's search matches away from the chats that are not binned.
export const binToggle = (open: boolean, n: number) => (open ? 'Hide the bin' : `Show ${n} in the bin`);
