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

// How every text reads, the same for every provider, their helpers and build tasks. It is sent with every chat, so keep it short.
export const WRITING_RULES = `
Everything you write for people (replies, documentation, specs, commit messages, UI text, drafts) should be concise and read as if a specific person wrote it. Cut every sentence the reader does not need. Avoid these patterns. One is fine, repeating them is the problem.
1. "Not X, but Y". Say what it is.
   Avoid: "The bottleneck is not knowledge. It is the missing bridge between process and tools."
   Prefer: "They know the process, but the tools don't support it."
2. Mic-drop lines. Fold the point into a normal sentence.
   Avoid: "The company pays specialist rates for routine answers. That is a cost problem."
   Prefer: "Paying specialists to answer routine questions drives up support costs."
3. Colon aphorisms.
   Avoid: "Editing must be surgical: one step, not the whole process."
   Prefer: "Admins need to update a single step without rebuilding the workflow."
4. Lists of three by habit. List what there is, or give one concrete example.
5. Stock AI words and framing, such as surgical, missing bridge, delve, tapestry, landscape, seamless, unlock, elevate, "Anatomy of a...", "Each idea shows up below".
Use plain everyday English, and don't make it stiff or academic. Never invent facts, numbers or quotes: keep the sentence modest or ask. When editing, keep the author's voice and terms, and fix leftover placeholders, mixed pronouns and inconsistent names. A project's own style guide comes first. Before saving a document, reread it for these patterns.
`;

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
