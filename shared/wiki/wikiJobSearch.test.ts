import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { type JobRow, searchWikiJobs, type WikiClaimRow, type WikiPageRow } from './wikiJobSearch';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/wiki-job-search.json', import.meta.url), 'utf8'));

type Row = WikiPageRow & WikiClaimRow & JobRow & { key: string };
type Case = {
  name: string;
  words: string[];
  people?: string[];
  pages: Row[];
  claims: Row[];
  jobs: Row[];
  out: { pages: string[]; claims: string[]; jobs: string[] };
};

for (const c of fixture.cases as Case[]) {
  it(`searchWikiJobs: ${c.name}`, () => {
    const r = searchWikiJobs(c.pages, c.claims, c.jobs, c.words, c.people);
    const keys = (rows: Row[]) => rows.map((x) => x.key);
    expect({ pages: keys(r.pages), claims: keys(r.claims), jobs: keys(r.jobs) }).toEqual(c.out);
  });
}
