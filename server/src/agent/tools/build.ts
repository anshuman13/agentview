import path from 'node:path';
import { z } from 'zod';
import { MAX_SET_HELPERS } from '../../../../shared/build/build.js';
import { isSpecPath } from '../../../../shared/build/specTasks.js';
import type { BuildAct } from '../../../../shared/protocol.js';
import { errText } from '../../../../shared/util.js';
import { defineTool } from './tool.js';

export const BUILD_RULES = [
  'When the user asks to build something task by task, overnight or until a time, start it with mcp__agentview__start_build instead of telling them to type /build.',
  'It opens a new chat in the project, linked under this chat and shown here as a build card with its state and progress, that draws a design first when a page or layout changes, writes a spec and builds its tasks one by one, each in a fresh context, committing without pushing. Without auto it waits for the user to approve the spec and stops on a blocked task; with until it starts nothing new after that time, and with find_more it looks for more work when all is built before then. A build uses at most 1 helper agent per task unless the user sets a number: pass helpers when they name one, and for a running build tell them to send /build helpers N in the build chat.',
  'A build that adds a page or changes a layout first waits in its own chat with a choice and then with a design to look at; tell the user to open it there.',
  'When the user says a waiting build looks good or to go ahead, approve it with mcp__agentview__approve_build instead of messaging the build chat or telling the user to tap Approve. In the design step that approves the newest version of every screen, so call it only when the user has seen the design. At the end such a build waits until the user has looked at each built screen beside its design; approving accepts them all.',
].join(' ');

// For a chat whose builds run on the engine.
export const ENGINE_BUILD_RULES = [
  'When the user asks to build something, task by task, overnight or until a time, settle the text before anything is drawn. Say in a few sentences what you understood. Find out yourself what you can, and ask the rest one question at a time, waiting for each answer. Then write the spec as text in the chat: what it does, what happens when something goes wrong, and what is left out. Change it until the user agrees.',
  'Only then draw its screens and write its plan with mcp__agentview__write_plan. A text the user has agreed on before is not asked about again, and a small fix needs one line of text and no drawing. They look at the plan here and start it with Build all, so do not tell them to type /build.',
  'The build then runs beside this chat: each task has an agent of its own, and the build merges and checks their work, commits without pushing and leaves a line here when a part is done. Do none of its tasks yourself, and do not wait for it.',
  'When a build goes on and the user wants one more feature in it, write its plan with add_to_build.',
  'mcp__agentview__build says how it stands, adds a task, pauses it or passes a message to a task. Look there before you say anything about a build, and pass on what the user says about a task as they said it.',
  'mcp__agentview__start_build is only for a spec that exists already. mcp__agentview__approve_build is only for older builds that run in a chat of their own.',
].join(' ');

const builds = 'This chat cannot run builds.';
const until = z
  .string()
  .regex(/^\d{1,2}:\d{2}$/)
  .optional()
  .describe('Start nothing new after this local time, HH:MM.');

export const engineStartTool = defineTool({
  name: 'start_build',
  description:
    'Build an existing spec in this chat, each task in an agent session of its own. For a request without a spec use write_plan. The user is asked about the check command of the spec before it runs.',
  schema: {
    spec: z.string().describe('.mekk/specs/<slug>.md in this project.'),
    auto: z
      .boolean()
      .optional()
      .describe('true only when the user asked for no approval: go on past blocked tasks and end without them.'),
    until,
    find_more: z
      .string()
      .trim()
      .min(1)
      .max(10_000)
      .optional()
      .describe(
        'With until, only when the user asked for it: what to try and look for when all is built before then. Without it the build stops.',
      ),
    helpers: z
      .number()
      .int()
      .min(1)
      .max(MAX_SET_HELPERS)
      .optional()
      .describe('How many tasks run at once. Only when the user gave a number.'),
  },
  async handler({ find_more: more, ...args }, { host, unattended }) {
    if (unattended || !host.builds) return builds;
    try {
      return await host.builds.start({ ...args, more });
    } catch (err) {
      return `Build not started: ${errText(err)}`;
    }
  },
});

type Steer = {
  do: string;
  task?: number;
  screen?: string;
  text?: string;
  files?: string[];
  now?: boolean;
  feature?: string;
};

// What is missing in the call, if anything.
function missing({ do: what, task, screen, text, feature }: Steer): string | undefined {
  if ((what === 'message' || what === 'add') && !text?.trim()) return `Give the text to ${what}.`;
  if (what === 'message' && !task) return 'Give the number of the task.';
  if (what === 'set_aside' && !task && !feature) return 'Give the number of the task or the id of the feature.';
  if (what === 'send_back' && !screen) return 'Give the id of the screen.';
}

// What the call asks of the build, or what is missing in it.
function actOf(steer: Steer): BuildAct | string {
  const { task, screen = '', text = '', files, now, feature } = steer;
  const words = text.trim();
  const lack = missing(steer);
  if (lack) return lack;
  switch (steer.do) {
    case 'message':
      return { op: 'message', task: task ?? 0, text: words };
    case 'set_aside':
      return { op: 'set_aside', ...(task ? { task } : { feature }) };
    case 'build_rest':
      return { op: 'build_rest' };
    case 'send_back':
      return { op: 'send_back', screen, text: words };
    case 'add':
      return { op: 'add', text: words, files };
    case 'pause':
      return { op: 'pause', now, feature };
    case 'resume':
      return { op: 'resume', feature };
    default:
      return { op: 'stop' };
  }
}

export const buildStateTool = defineTool({
  name: 'build',
  description:
    'Read or steer a build of this chat. state: what runs, what comes next, what waits for the user and, at the end, the result. message: pass words to the agent of a task, which also answers its question. add: a new task at the end. set_aside: the build goes on and ends without a task, or without what is not done of a feature, only when the user says so. build_rest: go on with everything that is not built, also after the end, and try again what failed. send_back: a built screen is wrong; give its id and what the user said, also after the build has ended. pause: after the tasks that run, or with now at once. With a feature that has started, the whole build pauses at once; one that has not is not started before the user resumes it. resume: goes on. stop ends the build for good, so only when the user asks for that.',
  schema: {
    do: z.enum(['state', 'message', 'add', 'set_aside', 'build_rest', 'send_back', 'pause', 'resume', 'stop']),
    task: z.number().int().min(1).optional().describe('For message and set_aside: the number of the task.'),
    screen: z.string().optional().describe('For send_back: the id of the screen.'),
    text: z
      .string()
      .optional()
      .describe('For message and send_back: what the user said. For add: one outcome in plain words.'),
    files: z
      .array(z.string())
      .optional()
      .describe('For add: the files it changes. Without any it runs alone, after the others.'),
    now: z.boolean().optional().describe('For pause: stop the agents that work.'),
    feature: z.string().optional().describe('For pause, resume and set_aside: the id of a feature, from state.'),
    build: z.string().optional().describe('The id of another build of this chat than the one that goes on now.'),
  },
  async handler({ build, ...args }, { host, unattended }) {
    if (unattended || !host.builds) return builds;
    if (args.do === 'state') return host.builds.state(build);
    const act = actOf(args);
    if (typeof act === 'string') return act;
    try {
      return await host.builds.act(build, act);
    } catch (err) {
      return `Not done: ${errText(err)}`;
    }
  },
});

export const buildTool = defineTool({
  name: 'start_build',
  description:
    'Start a build run in a new chat in a project: a spec, then its tasks one by one, each in a fresh context. The build chat is linked under this chat, which shows it as a build card. The same as typing /build there.',
  schema: {
    request: z.string().optional().describe('What to build, as the user said it. Omit when spec is given.'),
    spec: z
      .string()
      .optional()
      .describe('An existing spec to build, .mekk/specs/<slug>.md, relative to folder or absolute.'),
    folder: z.string().optional().describe("Absolute path of the project. Defaults to this chat's folder."),
    auto: z
      .boolean()
      .optional()
      .describe('true only when the user asked for no approval: skip blocked tasks instead of waiting.'),
    until,
    find_more: z
      .boolean()
      .optional()
      .describe('true only when the user asked for it: with until, look for more work when all is built before then.'),
    helpers: z
      .number()
      .int()
      .min(0)
      .max(MAX_SET_HELPERS)
      .optional()
      .describe('Helper agents each task may use. Only when the user gave a number; without it a task uses at most 1.'),
  },
  async handler({ request, spec, folder, auto, until, find_more, helpers }, { cwd, chatId, host, unattended }) {
    // A build chat is not sandboxed, so a job may not open one.
    if (unattended) return 'An unattended chat cannot start builds.';
    if (!host.startBuild) return 'This chat cannot start builds.';
    const dir = path.resolve(folder ?? cwd);
    const rel = spec ? path.relative(dir, path.resolve(dir, spec)) : '';
    if (spec && !isSpecPath(rel)) return `No spec at ${spec} in ${dir}.`;
    const what = rel || request?.replace(/\s+/g, ' ').trim();
    if (!what) return 'Give a request or a spec.';
    const count = helpers === undefined ? '' : `helpers ${helpers}`;
    const line = ['/build', auto && 'auto', until && `until ${until}${find_more ? ' find more work' : ''}`, count, what]
      .filter(Boolean)
      .join(' ');
    try {
      return `Build started in a new chat (${await host.startBuild(dir, line, chatId)}): ${line}`;
    } catch (err) {
      return `Build not started: ${errText(err)}`;
    }
  },
});

export const approveBuildTool = defineTool({
  name: 'approve_build',
  description:
    'Approve the spec of a build this chat started, or resume one that is paused or blocked, as Build all or Resume on its build card does. A build in its design step gets the newest version of every screen approved; one that waits for how to start takes the picked path, and one that shows its built screens gets all of them accepted. Without chat it approves every waiting build this chat started.',
  schema: {
    chat: z.string().optional().describe('The build chat id from the start_build result, to approve only that build.'),
  },
  async handler({ chat }, { chatId, host }) {
    if (!host.approveBuild || !chatId) return 'This chat cannot approve builds.';
    return host.approveBuild(chatId, chat);
  },
});
