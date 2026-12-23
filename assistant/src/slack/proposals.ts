import type { Database } from 'bun:sqlite';
import { PROFILE } from './slackSave.js';
import { applyChanges, type Change } from '../core/sync.js';

// The page's id by its title; a missing or rejected page is proposed anew.
export function proposalPage(db: Database, title: string, section: string, now: number) {
  const row = db
    .prepare(
      "SELECT id FROM pages WHERE profile = ? AND deleted = 0 AND lower(title) = lower(?) AND COALESCE(state, 'live') != 'rejected'",
    )
    .get(PROFILE, title) as { id: string } | null;
  if (row) return row.id;
  const id = crypto.randomUUID();
  applyChanges(db, [
    {
      table: 'pages',
      id,
      profile: PROFILE,
      updated_at: now,
      fields: { title, section, summary: null, sort: now, state: 'proposed' },
    },
  ]);
  return id;
}

type Claim = {
  id: string;
  text: string;
  page: string;
  heading: string;
  source: { label: string; url?: string };
  by: string;
  why: string;
};

export const proposedClaim = (now: number, c: Claim): Change => ({
  table: 'facts',
  id: c.id,
  profile: PROFILE,
  updated_at: now,
  fields: {
    text: c.text,
    page_id: c.page,
    heading: c.heading,
    sources: JSON.stringify([{ kind: 'slack', ...c.source }]),
    at: now,
    state: 'proposed',
    replaces: null,
    added_by: c.by,
    why: c.why,
  },
});
