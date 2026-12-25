import { z } from 'zod';
import { APP_VIEW, DESIGN_DIR, DRAW_RULES } from '../../../../shared/build/design.js';
import { MAX_NAME } from '../../../../shared/build/plan/plan.js';
import { defineTool, type Tool } from './tool.js';

const ids = (what: string) => z.array(z.string()).optional().describe(what);

const task = z.object({
  id: z.string().describe('kebab-case, unique in the plan.'),
  name: z.string().describe(`One outcome in plain words, at most ${MAX_NAME} characters.`),
  what: z
    .string()
    .describe('What to build, for an agent that knows nothing of this chat. Name code by its real names.'),
  subtasks: z
    .array(
      z.object({
        name: z.string().describe(`One outcome in plain words, at most ${MAX_NAME} characters.`),
        what: z.string().describe('What to build and how its code is proved, in a few sentences.'),
      }),
    )
    .optional()
    .describe(
      'The pieces of this task, in the order its agent builds them. Then what holds only what they share. Leave out for a task that is one piece.',
    ),
  files: ids(
    'Files and folders it changes. Two tasks that share one never run at once; a task without any runs alone.',
  ),
  screens: ids('Ids of the screens it changes. Each screen of the plan needs a task.'),
  after: ids('Ids of the tasks that have to be done first.'),
  first: z.boolean().optional().describe('true for the riskiest task of its part, which is then built first there.'),
  refs: ids(
    'Requirement ids such as R1 that it covers, each one the start of a line in details. Without any the task gets all of details.',
  ),
  done: z
    .string()
    .describe(
      'The quick check of its own code that proves it. No app, emulator, test server or picture: the feature is tested once when it is finished.',
    ),
  commands: z
    .array(
      z.object({
        command: z.string().describe('The whole command on one line, exactly as the task will run it.'),
        why: z.string().describe('What it does and why the task needs it, in one sentence the user understands.'),
      }),
    )
    .optional()
    .describe(
      'Commands of this task that need the permission of the user, such as one that reaches another machine, installs, deploys or deletes. They are asked before a build for the night. Leave out reading, editing, tests and commits. Name them in what too.',
    ),
  questions: z
    .array(
      z.object({
        question: z.string(),
        answers: z
          .array(z.object({ answer: z.string(), result: z.string().describe('What the user gets with it.') }))
          .describe('2 to 4.'),
      }),
    )
    .optional()
    .describe(
      'Only what you asked in the chat and the user left open. They are asked again before a build for the night, else when the task gets there.',
    ),
});

const screen = z.object({
  id: z.string().describe('kebab-case, and the name of its drawing.'),
  name: z.string().describe('As the app shows it, without commas.'),
  app: z.string().describe('desktop or phone. A screen that changes in both is listed twice, under two names.'),
  change: z.string().describe('new, layout (parts moved, added or removed) or small (a label, an icon, one more row).'),
  why: z.string().describe('What changes there, in a few words.'),
  now: z
    .string()
    .optional()
    .describe(
      'For a screen that exists: the path in this project of a picture (PNG, JPEG, WebP) or HTML drawing of it today.',
    ),
  reference: z
    .object({ name: z.string(), image: z.string() })
    .optional()
    .describe('An existing screen it should look like, with the path of a picture of it in this project.'),
});

const part = z.object({
  id: z.string().describe('kebab-case. It stays the same when the part changes.'),
  name: z.string().describe(`At most ${MAX_NAME} characters.`),
  notice: z.string().describe('One line on what the user will notice.'),
  screens: z.array(screen).optional().describe('Leave out for a part that changes no screen.'),
  tasks: z.array(task),
  proof: z.string().describe('How the finished feature is tested, once in the real apps, in words the user knows.'),
});

const decision = z.object({
  id: z.string().describe('kebab-case'),
  what: z.string().describe('What you decided, in one sentence the user understands.'),
  why: z.string().describe('Why, in one sentence.'),
});

const choice = z.object({
  id: z.string().describe('kebab-case'),
  question: z.string(),
  options: z.array(z.string()).describe('2 to 4 short answers.'),
  pick: z.string().describe('The option you would pick, exactly as in options.'),
  why: z.string(),
  shows: ids('Ids of the screens whose drawing shows the pick.'),
});

const first = 'Needed the first time.';

export const planTool = defineTool({
  name: 'write_plan',
  description: [
    'Write or change the plan of a build in this chat. The user sees it as pictures with Build all, which approves its drawings, tasks, decisions and check command together. The spec file for the task agents is made from it, so write no such file yourself.',
    'Call it and draw only once the user has agreed on the text of the spec in this chat. Skip that when the plan starts by itself: then ask nothing and decide yourself.',
    `Then draw each screen that is new or gets another layout, as ${DESIGN_DIR}/<slug>/<screen id>.v1.html (${APP_VIEW.desktop}; ${APP_VIEW.phone}). After that call this once with everything. Change no code. A small change needs no drawing.`,
    'When the user asks for a change, wants another decision or sends notes on a drawing: change the drawing in its own file (a complete redesign gets the next version number), then call this with the slug and only the parts and decisions that change, each one whole. What you leave out stays. A question you only answer.',
    'Each part is one feature. They are built one after the other in this order, so a part comes after the ones it needs. Use as many as the request has. Ask the user what only they can decide before you write the plan. Save everything you decided by yourself in decisions, also when there was no other option.',
    'Group the work of a feature into parent tasks. Pieces that touch the same files or screens, or build on each other, are subtasks of one task, and one agent builds that whole task. Another task is only for work that another agent can do on its own.',
    'Mekk gives every task and review the testing rules. Write none in the plan: no pictures, emulator, test server or full check in a task.',
    'Rules for a drawing:',
    ...DRAW_RULES,
  ].join(' '),
  schema: {
    slug: z.string().describe('Short kebab-case name of the build, also of its drawings folder and its spec.'),
    title: z.string().optional().describe(`A few words. ${first}`),
    goal: z.string().optional().describe(`What done looks like, in one sentence. ${first}`),
    story: z
      .array(z.object({ title: z.string(), detail: z.string().optional() }))
      .optional()
      .describe('How it goes in short steps, such as "Customer asks" with detail "on the order page".'),
    parts: z.array(part).optional().describe(first),
    decisions: z
      .array(decision)
      .optional()
      .describe(`Everything you decided by yourself. An empty list when there is nothing. ${first}`),
    choices: z
      .array(choice)
      .optional()
      .describe('Only to change a choice that an older plan already has. A new one is refused.'),
    untouched: ids(`What stays as it is, such as "Checkout". An empty list when there is nothing to say. ${first}`),
    note: z.string().optional().describe('What else is good to know, in one or two sentences.'),
    check: z
      .string()
      .optional()
      .describe(
        `The one command that runs this project's check, on what each task or subtask changed and on each feature, or "skip" for one small task. ${first}`,
      ),
    details: z
      .string()
      .optional()
      .describe(`The requirements and the technical design in Markdown, for the task agents. ${first}`),
    cut: z
      .array(z.object({ screen: z.string(), out: z.string() }))
      .optional()
      .describe(
        'For each new or changed drawing: what you took out when you went over it once more to show less, or why nothing could go. Needed for each of them.',
      ),
    add_to_build: z
      .boolean()
      .optional()
      .describe(
        'true when the parts belong in the build that goes on in this chat. They are then built after the ones there. Give their screens ids and names that build does not have.',
      ),
    remove: ids('Ids of parts, decisions and choices to take out.'),
    replace_spec: z
      .boolean()
      .optional()
      .describe('true only after this tool said that the spec was edited outside the plan and you have read it.'),
  },
  async handler(args, { host, unattended }) {
    if (host.task) return host.task.plan(args);
    if (unattended || !host.plans) return 'This chat cannot write plans.';
    return host.plans.write(args);
  },
}) as Tool;
