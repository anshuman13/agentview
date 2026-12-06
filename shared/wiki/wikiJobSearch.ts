// One wiki and job search for the Search page, the palette and Android (SearchLogic.kt): match every word, then rank.
// The caller passes the rows it may show (live pages, current claims, live jobs). These rows have no people field,
// so each @person (without the @) is one more word to match.
export type WikiPageRow = { title?: string | null; summary?: string | null; updated_at?: number | null };
export type WikiClaimRow = {
  text?: string | null;
  sources?: string | null;
  at?: number | null;
  updated_at?: number | null;
};
export type JobRow = { name?: string | null; prompt?: string | null; updated_at?: number | null };

const lower = (s: string | null | undefined) => (s ?? '').toLowerCase();

const labels = (sources: string | null | undefined) => {
  try {
    const list = JSON.parse(sources || '[]');
    return Array.isArray(list) ? list.map((s) => s?.label ?? '').join(' ') : '';
  } catch {
    return '';
  }
};

// Every word in the title or body. Every word in the title first, then some, then none; newest first within a tier.
function rank<T>(
  rows: T[],
  words: string[],
  title: (r: T) => string | null | undefined,
  body: (r: T) => string,
  at: (r: T) => number,
): T[] {
  if (!words.length) return [];
  const scored: { row: T; tier: number; at: number }[] = [];
  for (const row of rows) {
    const t = lower(title(row));
    const hay = `${t} ${lower(body(row))}`;
    if (!words.every((w) => hay.includes(w))) continue;
    const inTitle = words.filter((w) => t.includes(w)).length;
    scored.push({ row, tier: inTitle === words.length ? 0 : inTitle > 0 ? 1 : 2, at: at(row) });
  }
  return scored.sort((a, b) => a.tier - b.tier || b.at - a.at).map((s) => s.row);
}

export function searchWikiJobs<P extends WikiPageRow, C extends WikiClaimRow, J extends JobRow>(
  pages: P[],
  claims: C[],
  jobs: J[],
  words: string[],
  people: string[] = [],
) {
  const ws = [...words, ...people].map(lower).filter(Boolean);
  return {
    pages: rank(
      pages,
      ws,
      (p) => p.title,
      (p) => lower(p.summary),
      (p) => p.updated_at ?? 0,
    ),
    claims: rank(
      claims,
      ws,
      (c) => c.text,
      (c) => labels(c.sources),
      (c) => c.at ?? c.updated_at ?? 0,
    ),
    jobs: rank(
      jobs,
      ws,
      (j) => j.name,
      (j) => lower(j.prompt),
      (j) => j.updated_at ?? 0,
    ),
  };
}
