import { describe, expect, it } from 'bun:test';
import { pageClaims, type Fact } from './wiki';
import { wikiMarkdown } from './wikiMarkdown';

const fact = (id: string, heading: string | null, text: string, extra: Partial<Fact> = {}): Fact => ({
  id,
  profile: 'work',
  version: 0,
  updated_at: 0,
  deleted: 0,
  field_times: '{}',
  dirty: 0,
  text,
  item_id: null,
  superseded_by: null,
  page_id: 'p',
  heading,
  sources: null,
  at: Date.now(),
  contested: null,
  state: null,
  replaces: null,
  added_by: null,
  used_count: null,
  used_at: null,
  why: null,
  decided_at: null,
  reject_reason: null,
  ...extra,
});
const md = (facts: Fact[]) => wikiMarkdown('Page', pageClaims(facts, 'p'));

describe('wikiMarkdown', () => {
  it('copies every claim past the on-screen window', () => {
    const facts = Array.from({ length: 60 }, (_, i) => fact(`f${i}`, 'One', `Claim ${i}`, { at: Date.now() - i }));
    expect(md(facts).match(/^- /gm)).toHaveLength(60);
  });
});
