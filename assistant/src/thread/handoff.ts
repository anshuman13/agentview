import { tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { nextRun, SCHEDULE_HELP } from '../../../shared/tasks/schedule.js';
import { TELL_RULE, tellTool } from '../focus/tell.js';
import { type JobCard, newCard, type RoutineCard, whenWords } from './card.js';

type Fields = Record<string, string | number | null>;
// What a question's row becomes instead of getting an answer.
export type Hand = { fields: Fields | null };

export const HAND_RULES = [
  'Four kinds of request get no answer from you. Call the tool straight away, before you look anything up, and write nothing after it:',
  '- start_job when it needs more than a short answer or a few lookups, such as comparing several things, going through many messages or writing a longer text.',
  '- propose_routine when I want something done again and again or at a later time, such as "every Monday check the disk". It only shows me a proposal, and I start it myself.',
  '- offer_session when it means changing code or files, running commands or opening a pull request.',
  TELL_RULE,
].join('\n');

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const HANDED = text('Done. End here without an answer.');

export const sessionTool = (offer: (s: NonNullable<JobCard['session']>) => string) =>
  tool(
    'offer_session',
    'Offer me a coding session on my Mac for something that changes code or files. I start it myself.',
    {
      title: z.string().min(1).max(60).describe('A few words'),
      prompt: z
        .string()
        .min(1)
        .max(8000)
        .describe('The full instructions for the coding agent, which sees nothing else'),
    },
    async (a) => text(offer({ title: a.title, prompt: a.prompt })),
  );

export function proposal(
  a: { name: string; prompt: string; schedule: string; tells: 'found' | 'always' },
  now: number,
): Fields | null {
  const schedule = a.schedule.trim().toLowerCase();
  if (nextRun(schedule, now) === null) return null;
  const quiet = a.tells === 'found';
  const card: RoutineCard = {
    name: a.name.trim(),
    prompt: a.prompt.trim(),
    schedule,
    when: whenWords(schedule, now),
    quiet: quiet ? 1 : 0,
    tells: quiet ? 'Tells you only when it finds something' : 'Tells you every time',
  };
  return {
    kind: 'routine',
    state: 'proposed',
    step: JSON.stringify(card),
    answer: `I proposed the routine "${card.name}". ${card.when ?? schedule}. ${card.tells}.`,
  };
}

export const handTools = (hand: Hand) => [
  tool(
    'start_job',
    'Turn my request into a longer job that runs on its own and shows me its steps.',
    {
      title: z.string().min(1).max(60).describe('What it does, such as "Comparing venues"'),
      steps: z.array(z.string().min(1).max(80)).min(1).max(6).describe('The steps in order, a few words each'),
    },
    async (a) => {
      hand.fields = { kind: 'job', state: 'asked', step: JSON.stringify(newCard(a.title, a.steps)) };
      return HANDED;
    },
  ),
  tool(
    'propose_routine',
    'Show me a routine to start. Nothing is saved until I tap Start.',
    {
      name: z.string().min(1).max(40).describe('Such as "Check disk space"'),
      prompt: z.string().min(1).max(4000).describe('What to do each time, complete on its own'),
      schedule: z.string().describe(`${SCHEDULE_HELP}. Days are mon to sun. 09:00 when I name no time`),
      tells: z.enum(['found', 'always']).describe('found: only when there is something to report, the usual choice'),
    },
    async (a) => {
      const fields = proposal(a, Date.now());
      if (!fields) return text(`That schedule never runs. Use ${SCHEDULE_HELP}.`);
      hand.fields = fields;
      return HANDED;
    },
  ),
  tellTool(hand),
  sessionTool((session) => {
    hand.fields = {
      kind: 'job',
      state: 'done',
      step: JSON.stringify({ ...newCard(session.title), session, ended_at: Date.now() }),
      answer: 'This changes code, so it runs as a session on your Mac.',
    };
    return HANDED.content[0].text;
  }),
];
