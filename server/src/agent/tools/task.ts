import { z } from 'zod';
import { DESIGN_STATES, DESIGN_THEMES } from '../../../../shared/build/design.js';
import type { TaskLink } from '../types.js';
import { MAX_NAME } from '../../../../shared/build/plan/plan.js';
import { dataFindTool } from './data.js';
import { planTool } from './plan.js';
import { defineTool, type Tool } from './tool.js';

const NO_TASK = 'This chat does not work on a task of a build.';

export const taskDoneTool = defineTool({
  name: 'task_done',
  description:
    "Report this build task as done, after its work is committed. The build then merges and checks it. Only this call finishes the task: ending your turn doesn't.",
  schema: {
    summary: z
      .string()
      .min(1)
      .max(1000)
      .describe('What changed and what a later task needs to know, in 1 to 4 short sentences.'),
    works: z
      .string()
      .max(300)
      .optional()
      .describe(
        'What the user can do now that they could not before, in one plain sentence. Omit when they notice nothing.',
      ),
    no_commit: z.string().min(1).max(300).optional().describe('Only when the task needed no commit: why not.'),
  },
  async handler({ summary, works, no_commit }, { host }) {
    return host.task ? host.task.done({ summary, works, noCommit: no_commit }) : NO_TASK;
  },
});

export const taskBlockedTool = defineTool({
  name: 'task_blocked',
  description:
    'Ask the user for a decision this build task cannot go on without. The task waits for the answer, which comes as a message in this session. End your turn after the call.',
  schema: {
    question: z.string().min(1).max(500).describe('The question, in words the user knows.'),
    example: z.string().max(500).optional().describe('One concrete example that shows what the question is about.'),
    answers: z
      .array(
        z.object({
          answer: z.string().min(1).max(200),
          result: z.string().min(1).max(300).describe('What the user gets with this answer.'),
        }),
      )
      .min(2)
      .max(5),
  },
  async handler({ question, example, answers }, { host }) {
    if (!host.task) return NO_TASK;
    return host.task.blocked({
      question,
      example,
      answers: answers.map((a) => ({ text: a.answer, result: a.result })),
    });
  },
});

const pictures = z
  .array(
    z.object({
      state: z.enum(DESIGN_STATES),
      theme: z.enum(DESIGN_THEMES),
      file: z.string().describe('The path of the PNG.'),
    }),
  )
  .max(8);

const screenDoneTool = defineTool({
  name: 'screen_done',
  description:
    'Hand in real pictures of a screen this task built, as soon as it works. The user sees them in place of its drawing. Never a picture of the drawing. Call it again when the screen changes after it.',
  schema: { screen: z.string().describe('Its name or id.'), pictures: pictures.min(1) },
  async handler(r, { host }) {
    return host.task ? host.task.shot(r) : NO_TASK;
  },
});

const unchecked = z
  .array(z.string().min(1).max(300))
  .max(10)
  .describe('What nobody could check, each in a few words the user knows, such as "A refund to a real card".');

const reviewDoneTool = defineTool({
  name: 'review_done',
  description: 'Hand in the review, with an entry for every screen you were given. Only this call finishes it.',
  schema: {
    checked: z
      .string()
      .min(1)
      .max(500)
      .describe('What you checked and found right, in one or two sentences the user knows. No file names.'),
    unchecked,
    findings: z
      .array(
        z.object({
          serious: z.boolean().describe('It must be fixed before this is used.'),
          text: z.string().min(1).max(500).describe('"<file>:<line> <what fails and when>".'),
        }),
      )
      .max(30),
    screens: z
      .array(
        z.object({
          id: z.string(),
          pictures,
          differences: z.array(
            z.object({
              state: z.enum(DESIGN_STATES),
              x: z.number().min(0).max(100).describe('Where it is in the picture, in percent from its left.'),
              y: z.number().min(0).max(100).describe('In percent from its top.'),
              text: z.string().min(1).max(500).describe('What differs, in one sentence.'),
            }),
          ),
          problem: z.string().max(500).optional().describe('Why pictures are missing. Only then.'),
        }),
      )
      .describe('An entry for every screen you were given. Empty without one.'),
  },
  async handler(r, { host }) {
    return host.task ? host.task.step({ kind: 'review', ...r }) : NO_TASK;
  },
});

const recapDoneTool = defineTool({
  name: 'recap_done',
  description:
    'Hand in what the user has now. Only this call finishes the recap. Write for someone who knows the product and not the code: plain words, no file names, no task numbers.',
  schema: {
    parts: z
      .array(
        z.object({
          id: z.string(),
          now: z
            .string()
            .min(1)
            .max(200)
            .describe('What works now, or for a part that is not finished what is there and what is missing.'),
          try: z
            .string()
            .max(200)
            .optional()
            .describe('How to try it, such as "Open any paid order from the last 30 days". Omit when it cannot be.'),
        }),
      )
      .describe('One entry per part you were given.'),
    left: z
      .array(
        z.object({
          task: z.number().int().min(1).optional().describe('The number of the task that waits for it.'),
          title: z.string().min(1).max(100).describe('What the user has to do, such as "Add the mail password".'),
          detail: z.string().max(300).describe('What happens then.'),
        }),
      )
      .max(10)
      .describe('Only what needs the user. Each task that is not done has one.'),
    unchecked,
  },
  async handler(r, { host }) {
    return host.task ? host.task.step({ kind: 'recap', ...r }) : NO_TASK;
  },
});

const why = z.string().min(1).max(200).describe('Why it is worth doing, in one sentence the user understands.');

const lookDoneTool = defineTool({
  name: 'look_done',
  description:
    'Hand in the one thing the search found, or nothing. Only this call finishes the search. Give small or planned, never both.',
  schema: {
    small: z
      .object({
        name: z.string().min(1).max(MAX_NAME).describe('The outcome in plain words.'),
        notice: z.string().min(1).max(160).describe('One line on what the user will notice.'),
        why,
        what: z
          .string()
          .min(1)
          .max(2000)
          .describe('What to change, for an agent that knows nothing of this search. Name code by its real names.'),
        files: z
          .array(z.string().regex(/^[^`\r\n]{1,500}$/))
          .max(50)
          .describe('The files it changes.'),
        screens: z.array(z.string().max(200)).max(10).describe('Names of screens of this build that it changes.'),
        done: z.string().min(1).max(500).describe('The check that proves it.'),
      })
      .optional()
      .describe('A bug or a small change. The build makes and reviews it now.'),
    planned: z
      .object({ slug: z.string().describe('The slug you gave write_plan.'), why })
      .optional()
      .describe(
        'A new feature or a new layout, after write_plan has taken its plan. The build makes and reviews it now.',
      ),
    tried: z
      .string()
      .min(1)
      .max(300)
      .optional()
      .describe('Where you looked and what you tried, in one sentence, so the next search looks elsewhere.'),
  },
  async handler(r, { host }) {
    return host.task ? host.task.step({ kind: 'look', ...r }) : NO_TASK;
  },
});

export const TASK_TOOLS = [taskDoneTool, taskBlockedTool] as Tool[];

// What the agent of a task, or of a step after the tasks of a build, hands its work in with.
export const taskTools = (kind: TaskLink['kind']) =>
  ({
    task: [...TASK_TOOLS, screenDoneTool],
    review: [reviewDoneTool],
    recap: [recapDoneTool],
    look: [lookDoneTool, planTool, dataFindTool],
  })[kind] as Tool[];
