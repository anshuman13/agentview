import { z } from 'zod';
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

export const TASK_TOOLS = [taskDoneTool, taskBlockedTool] as Tool[];
