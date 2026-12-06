import type { CardAsk, CardInfo } from '../../../../shared/board/board';
import type { Repo } from '../../../../shared/protocol';
import { apiUrl, fetchJson, postJson } from '../../app/api';

// The board's server calls: card tokens and spec progress, a repo's specs, and the repos a card can point at.
export const fetchCardInfo = (cards: CardAsk[]) => postJson<Record<string, CardInfo>>('/api/board', { cards });

export const fetchSpecs = (repo: string) =>
  fetchJson<string[]>(apiUrl(`/api/board/specs?cwd=${encodeURIComponent(repo)}`)).then((s) =>
    Array.isArray(s) ? s : [],
  );

// Git repos only, as the jobs repo picker lists them: a folder path and its name.
export const fetchRepos = () =>
  fetchJson<Repo[]>(apiUrl('/api/repos')).then((r) =>
    (Array.isArray(r) ? r : []).filter((x) => x.branch).map((x) => ({ value: x.cwd, label: x.name })),
  );
