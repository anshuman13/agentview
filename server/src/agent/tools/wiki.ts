import { z } from 'zod';
import { profileOf } from '../../settings.js';
import { isOld as isOldClaim } from '../../../../shared/wiki/claimAge.js';
import { neverStore } from '../../../../shared/wiki/neverStore.js';
import { norm, samePage, similarClaim } from '../../../../shared/wiki/claimMatch.js';
import { decisionHistory, gateProposal, type FactRow } from '../../../../shared/build/proposalGate.js';
import {
  givenPreferences,
  heldPreferences,
  preferenceLine,
  type Preference,
} from '../../../../shared/workspace/preferences.js';
import { errText } from '../../../../shared/util.js';
import {
  hubGet,
  hubPush,
  hubRows,
  hubUsed,
  mirrored,
  type HubChange,
  type HubRow,
} from '../../integrations/assistant.js';
import { defineTool } from './tool.js';

export const WIKI_RULES = [
  "You can add to the user's wiki with mcp__agentview__wiki_propose. Nothing goes live until the user approves it.",
  'Propose decisions, ownership, how a system works, who works on what and status.',
  'Put each claim on a topic page under a heading: find the page with wiki_search, read it with wiki_page, or name a new page with its section.',
  'Write claims the way a good internal wiki does: one or two specific sentences that lead with the subject and carry the detail a colleague needs, such as names, numbers, limits, ticket and PR ids and absolute dates.',
  'Bad: "The team uses a gateway for APIs." Good: "As of 3 Mar 2026 the API gateway runs in prod, deploys on merge to main and limits each user to 60 requests a minute (PLAT-412)."',
  'Date anything that can change ("As of 28 Oct 2026, ..."). Prefer several specific claims over one summary. Give each claim its sources (Slack, Linear or PR links).',
  'Call wiki_search first. Do not repeat a live, proposed or rejected claim; pass replaces when a claim updates or contradicts a live one. Prefer the newest claims; treat old, retired and superseded ones as history and contested ones as unsettled.',
  'Never propose secrets, credentials, tokens or file contents.',
  'When the user asks to remove a claim, retire it with wiki_retire.',
].join(' ');

export type Memory = { id: string; text: string };

// The profile's approved Memory claims for the system text, pinned first, then newest. It reads what the hub mirror
// holds, so a hub that is down never delays a chat start. The hub counts what the chat was given.
// live: also those that do not fit.
export function preferences(cwd: string): { text: string; given: Memory[]; live: Memory[] } {
  const profile = profileOf(cwd);
  const facts = mirrored('facts') as (HubRow & Preference)[];
  const { given, left } = givenPreferences(facts, profile);
  hubUsed(
    profile,
    given.map((r) => r.id),
  );
  const lines = given.map((r) => preferenceLine(r.text as string));
  if (left) lines.push(`${left} more: use wiki_search`);
  const memory = (r: Preference): Memory => ({ id: r.id, text: r.text as string });
  return {
    text: lines.length ? `The user's approved preferences:\n${lines.join('\n')}` : '',
    given: given.map(memory),
    live: heldPreferences(facts, profile).map(memory),
  };
}

const PROFILE = z
  .enum(['work', 'personal'])
  .optional()
  .describe("Which wiki: work or personal. Defaults to the profile of the chat's folder");
const state = (r: HubRow) => (r.state as string | null) ?? 'live';
// Old claims (shared/wiki/claimAge.ts) are kept apart so they do not crowd out current ones.
const isOld = (f: HubRow) =>
  isOldClaim({
    state: state(f),
    page_id: typeof f.page_id === 'string' ? f.page_id : null,
    at: typeof f.at === 'number' ? f.at : null,
    used_at: typeof f.used_at === 'number' ? f.used_at : null,
  });
const day = (f: HubRow) =>
  typeof f.at === 'number' && f.at > 0 ? new Date(f.at).toISOString().slice(0, 10) : 'undated';
const where = (f: HubRow) => (f.page_title ? ` (on ${f.page_title}${f.heading ? ` / ${f.heading}` : ''})` : '');
const contestNote = (f: HubRow) => {
  if (typeof f.contested !== 'string' || !f.contested) return '';
  try {
    return (JSON.parse(f.contested) as { note?: string }).note?.trim() || 'no note';
  } catch {
    return 'no note';
  }
};
const claim = (f: HubRow) =>
  `- [${f.id}] (${day(f)}, ${state(f)}${f.superseded_by ? ', superseded' : ''}${state(f) !== 'retired' && isOld(f) ? ', old' : ''}${f.contested ? `, contested: ${contestNote(f)}` : ''}) ${f.text}${where(f)}`;
const newest = (a: HubRow, b: HubRow) => ((b.at as number) ?? 0) - ((a.at as number) ?? 0);

// A chat reads only its own profile's wiki, so work chats never see personal claims and the other way round.
const own = async (cwd: string, profile = profileOf(cwd)) => {
  const [pages, facts] = await Promise.all([hubRows('pages'), hubRows('facts')]);
  return { pages: pages.filter((r) => r.profile === profile), facts: facts.filter((r) => r.profile === profile) };
};

export const wikiSearchTool = defineTool({
  name: 'wiki_search',
  description:
    "Search the user's wiki pages and claims, most relevant first, including proposed and rejected claims. Current claims come before superseded, retired and old ones, which may be out of date. Not every word has to match.",
  schema: { query: z.string(), profile: PROFILE },
  async handler({ query, profile }, { cwd }) {
    try {
      const p = profile ?? profileOf(cwd);
      const { pages, claims } = await hubGet<{ pages: HubRow[]; claims: HubRow[] }>(
        `/wiki/search?q=${encodeURIComponent(query)}&profile=${p}`,
      );
      const stale = (r: HubRow) => !!r.superseded_by || isOld(r);
      const lines = pages.map((r) => `- page [${r.id}] ${r.title} (${r.section ?? 'no section'}, ${state(r)})`);
      const shown = claims.filter((r) => !stale(r)).slice(0, 30);
      const old = claims.filter(stale).slice(0, 10);
      hubUsed(
        p,
        shown.filter((r) => state(r) === 'live').map((r) => String(r.id)),
      );
      return (
        [
          ...lines,
          ...shown.map(claim),
          ...(old.length ? ['Superseded, retired or old, may be out of date:', ...old.map(claim)] : []),
        ].join('\n') || 'Nothing matches.'
      );
    } catch (err) {
      return `Wiki search failed: ${errText(err)}`;
    }
  },
});

export const wikiPageTool = defineTool({
  name: 'wiki_page',
  description:
    "One wiki page's current claims by heading, newest first, with claim ids to pass as replaces. Retired and old claims are listed last and may be out of date.",
  schema: { id: z.string(), profile: PROFILE },
  async handler({ id, profile }, { cwd }) {
    const { pages, facts } = await own(cwd, profile);
    const page = pages.find((r) => r.id === id);
    if (!page) return `No page ${id}.`;
    const byHeading = new Map<string, string[]>();
    const mine = facts
      .filter((r) => r.page_id === id && (state(r) === 'live' || state(r) === 'retired') && !r.superseded_by)
      .sort(newest);
    for (const f of mine.filter((r) => !isOld(r))) {
      const h = (f.heading as string) || 'Notes';
      byHeading.set(h, [...(byHeading.get(h) ?? []), claim(f)]);
    }
    const old = mine.filter(isOld).map(claim);
    hubUsed(
      page.profile as string,
      mine.filter((r) => !isOld(r)).map((r) => String(r.id)),
    );
    return [
      `# ${page.title}`,
      ...[...byHeading].map(([h, cs]) => `## ${h}\n${cs.join('\n')}`),
      ...(old.length ? [`## Older (retired or over 90 days, may be out of date)\n${old.join('\n')}`] : []),
    ].join('\n');
  },
});

export const wikiProposeTool = defineTool({
  name: 'wiki_propose',
  description:
    'Propose a claim of one or two specific sentences for the user to approve. page is an existing page id, or a new page title together with section.',
  schema: {
    text: z.string().max(400),
    sources: z
      .array(
        z.object({
          kind: z.enum(['slack', 'linear', 'pr', 'doc', 'meeting']),
          label: z.string(),
          url: z.string().optional(),
        }),
      )
      .default([]),
    page: z.string().optional().describe('Required: the wiki page the claim goes on'),
    section: z.string().optional().describe('Section for a new page'),
    heading: z.string().optional(),
    replaces: z.string().optional().describe('Id of the live claim this one supersedes'),
    why: z.string().max(200).optional().describe('Why you propose it, one short sentence'),
    profile: PROFILE,
  },
  async handler(a, { cwd, chatId, provider }) {
    if (!a.page?.trim()) return 'Not proposed: Memory learns what the user says by itself. Pass page for a wiki claim.';
    const profile = a.profile ?? profileOf(cwd);
    const now = Date.now();
    const { pages, facts } = await own(cwd, profile);
    const withText = facts.filter((r) => typeof r.text === 'string') as (HubRow & { text: string })[];
    const skip = gateProposal(a.text, 'agent', true, decisionHistory(withText as unknown as FactRow[]));
    if (skip) return `Not proposed: ${skip}. Do not propose it again.`;
    const extra = [a.page, a.section, a.heading, a.why, ...a.sources.flatMap((s) => [s.label, s.url])];
    const never = extra.map((t) => neverStore(t ?? '')).find(Boolean);
    if (never) return `Not proposed: The page, heading, why or sources contain ${never}. Leave it out.`;
    const current = withText.filter((r) => !r.superseded_by && ['live', 'proposed'].includes(state(r)));
    const same = current.find((r) => norm(r.text) === norm(a.text));
    if (same) return `Already ${state(same) === 'live' ? 'live' : 'proposed'} as [${same.id}].`;
    const similar = similarClaim(a.text, current);
    const similarNote = similar
      ? ` Similar to [${similar.id}]: ${similar.text}. Pass replaces if it updates that claim.`
      : '';
    const replaces = a.replaces
      ?.trim()
      .replace(/^\[(.*)\]$/, '$1')
      .trim();
    if (replaces && !facts.some((r) => r.id === replaces && state(r) === 'live' && !r.superseded_by))
      return `No live claim [${replaces}] to replace. Call wiki_search for its id, or leave replaces out.${similarNote}`;
    const changes: HubChange[] = [];
    const candidates = pages.map((r) => ({ id: r.id as string, title: String(r.title), state: state(r) }));
    const found = candidates.find((r) => r.id === a.page && r.state !== 'rejected') ?? samePage(a.page, candidates);
    let pageId = found?.id;
    if (!pageId) {
      if (!a.section) return 'A new page needs a section. Pass section, or an existing page id from wiki_search.';
      pageId = crypto.randomUUID();
      changes.push({
        table: 'pages',
        id: pageId,
        profile,
        updated_at: now,
        fields: { title: a.page, section: a.section, summary: null, sort: now, state: 'proposed' },
      });
    }
    const id = crypto.randomUUID();
    changes.push({
      table: 'facts',
      id,
      profile,
      updated_at: now,
      fields: {
        text: a.text,
        page_id: pageId,
        heading: a.heading ?? null,
        sources: JSON.stringify(a.sources),
        at: now,
        state: 'proposed',
        replaces: replaces || null,
        added_by: chatId ? `${provider}:${chatId}` : provider,
        why: a.why?.trim().slice(0, 200) || null,
      },
    });
    await hubPush(changes);
    const filed =
      found && found.id !== a.page && found.title !== a.page ? ` Filed under existing page ${found.title}.` : '';
    return `Proposed [${id}] for the user to approve.${filed}${similarNote}`;
  },
});

export const wikiRetireTool = defineTool({
  name: 'wiki_retire',
  description:
    'Retire a live or proposed wiki or memory claim the user asked to remove, by its id from wiki_search. It stops being given to new chats; the user can restore it in the wiki.',
  schema: { id: z.string(), profile: PROFILE },
  async handler({ id, profile }, { cwd }) {
    const key = id.trim().replace(/^\[(.*)\]$/, '$1');
    const { facts } = await own(cwd, profile);
    const fact = facts.find((r) => r.id === key);
    if (!fact || !['live', 'proposed'].includes(state(fact)))
      return `No live or proposed claim [${key}]. Call wiki_search for its id.`;
    await hubPush([
      {
        table: 'facts',
        id: key,
        profile: fact.profile as HubChange['profile'],
        updated_at: Date.now(),
        fields: { state: 'retired' },
      },
    ]);
    return `Retired [${key}]: ${fact.text}`;
  },
});
