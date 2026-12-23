import type { Database } from 'bun:sqlite';
import { tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type { Profile } from '../core/db.js';
import { linkCheck } from '../jobs/doneCheck.js';
import { titleOf } from './lookup.js';

const SHOWN = 3;

export type Source = {
  type: 'task' | 'meeting' | 'page' | 'link' | 'finance';
  id: string | null;
  title: string;
  url: string | null;
};

export const FINANCE: Source = { type: 'finance', id: null, title: 'Finance', url: null };

const Named = z.object({
  type: z.enum(['task', 'meeting', 'page', 'link', 'finance']),
  id: z.string().optional().describe('For a task, meeting or page: its id'),
  url: z.string().optional().describe('For a link: the address exactly as a tool result gave it'),
  title: z.string().max(200).optional().describe('For a link: what it points to'),
});
export type Named = z.infer<typeof Named>;

export const sourcesTool = (named: Named[]) =>
  tool(
    'name_sources',
    'Name what the answer rests on, the most useful first, at most 3. Call it once, just before you answer.',
    { sources: z.array(Named).max(10) },
    async (a) => {
      named.splice(0, named.length, ...a.sources);
      return { content: [{ type: 'text' as const, text: 'Noted. Now give the answer.' }] };
    },
  );

// A row must exist in the question's profile and a link must stand in a tool result, so a made-up one is left out.
export function checkedSources(db: Database, profile: Profile, named: Named[], results: string): Source[] {
  const shown = linkCheck(results);
  const seen = new Set<string>();
  return named
    .flatMap((n): Source[] => {
      if (n.type === 'finance') return [FINANCE];
      if (n.type === 'link') {
        const url = n.url?.trim() ?? '';
        return shown(url) ? [{ type: 'link', id: null, title: n.title?.trim() || new URL(url).hostname, url }] : [];
      }
      const title = n.id ? titleOf(db, profile, n.type, n.id) : null;
      return n.id && title !== null ? [{ type: n.type, id: n.id, title, url: null }] : [];
    })
    .filter((s) => {
      const key = `${s.type}:${s.id ?? s.url}`;
      return !seen.has(key) && seen.add(key);
    })
    .slice(0, SHOWN);
}
