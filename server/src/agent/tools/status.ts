import { z } from 'zod';
import { defineTool } from './tool.js';

export const STATUS_RULES = [
  'The user follows your work on a timeline instead of reading the whole chat, often from a phone.',
  'Use the mcp__agentview__set_status tool for this. Call it when you begin a task, whenever you move to a new step or your plan changes, and when you finish. Keep text to one short sentence about what you are doing right now.',
  'Report the work as tasks: when you finish one, pass done as one plain sentence saying what you changed, in the words the user would use, such as "Merged Plan first and Spec flow into one Build row" or "Removed Build from the Model picker". Name the change, not the process: never "Read the code", "Run the checks" or "Turn X off here". No code names. Under 100 characters. One call per finished task, not per tool call.',
  'Pass next as the remaining tasks, a few plain words each, in order. Send the full list every time, and an empty list when nothing is left.',
].join(' ');

// The one rule for the final reply, the same text for every provider. Subagents and lean build tasks have their own.
export const REPLY_RULES = [
  'Your final reply is read later, often on a phone, and a notification shows only its first line.',
  'Start with the outcome or the answer in one full sentence that names its subject, so it makes sense without the question.',
  'Then, only if it helps: what changed in plain words, how you checked it, what is not done or not checked, and what the user must decide.',
  'Under 80 words, also when you answer a question or explain code: leave out side cases and offer them instead. No headings, no list of files. Longer only when the user asks for detail.',
].join(' ');

export const statusTool = defineTool({
  name: 'set_status',
  description: 'Update the one-line status shown to the user about what you are doing right now.',
  schema: {
    text: z.string().max(200),
    done: z
      .string()
      .max(160)
      .optional()
      .describe(
        'The task you just finished, as one plain sentence saying what changed, such as "Merged Plan first and Spec flow into one Build row". Omit when nothing new is done.',
      ),
    next: z.array(z.string().max(120)).max(12).optional().describe('Remaining tasks, in order. Empty when done.'),
    agent: z.string().optional().describe('Set by AgentView for calls from a subagent. Never pass it yourself.'),
  },
  async handler({ text, done, next, agent }, { host }) {
    // A subagent's steps show in its own transcript; the chat's status line stays the main agent's.
    if (agent) return 'ok';
    host.setStatus(text, { done, next });
    return 'ok';
  },
});
