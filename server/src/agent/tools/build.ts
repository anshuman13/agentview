import path from 'node:path';
import { z } from 'zod';
import { MAX_SET_HELPERS } from '../../../../shared/build/build.js';
import { isSpecPath } from '../../../../shared/build/specTasks.js';
import { errText } from '../../../../shared/util.js';
import { defineTool } from './tool.js';

export const BUILD_RULES = [
  'When the user asks to build something task by task, overnight or until a time, start it with mcp__agentview__start_build instead of telling them to type /build.',
  'It opens a new chat in the project, linked under this chat and shown here as a build card with its state and progress, that draws a design first when a page or layout changes, writes a spec and builds its tasks one by one, each in a fresh context, committing without pushing. Without auto it waits for the user to approve the spec and stops on a blocked task; with until it finds more work for the goal until that time. A build uses at most 1 helper agent per task unless the user sets a number: pass helpers when they name one, and for a running build tell them to send /build helpers N in the build chat.',
  'A build that adds a page or changes a layout first waits in its own chat with a choice and then with a design to look at; tell the user to open it there.',
  'When the user says a waiting build looks good or to go ahead, approve it with mcp__agentview__approve_build instead of messaging the build chat or telling the user to tap Approve. In the design step that approves the newest version of every screen, so call it only when the user has seen the design. At the end such a build waits until the user has looked at each built screen beside its design; approving accepts them all.',
].join(' ');

export const buildTool = defineTool({
  name: 'start_build',
  description:
    'Start a build run in a new chat in a project: a spec, then its tasks one by one, each in a fresh context. The build chat is linked under this chat, which shows it as a build card. The same as typing /build there.',
  schema: {
    request: z.string().optional().describe('What to build, as the user said it. Omit when spec is given.'),
    spec: z
      .string()
      .optional()
      .describe('An existing spec to build, .agentview/specs/<slug>.md, relative to folder or absolute.'),
    folder: z.string().optional().describe("Absolute path of the project. Defaults to this chat's folder."),
    auto: z
      .boolean()
      .optional()
      .describe('true only when the user asked for no approval: skip blocked tasks instead of waiting.'),
    until: z
      .string()
      .regex(/^\d{1,2}:\d{2}$/)
      .optional()
      .describe('Keep going and find more work for the goal until this local time, HH:MM.'),
    helpers: z
      .number()
      .int()
      .min(0)
      .max(MAX_SET_HELPERS)
      .optional()
      .describe('Helper agents each task may use. Only when the user gave a number; without it a task uses at most 1.'),
  },
  async handler({ request, spec, folder, auto, until, helpers }, { cwd, chatId, host, unattended }) {
    // A build chat is not sandboxed, so a job may not open one.
    if (unattended) return 'An unattended chat cannot start builds.';
    if (!host.startBuild) return 'This chat cannot start builds.';
    const dir = path.resolve(folder ?? cwd);
    const rel = spec ? path.relative(dir, path.resolve(dir, spec)) : '';
    if (spec && !isSpecPath(rel)) return `No spec at ${spec} in ${dir}.`;
    const what = rel || request?.replace(/\s+/g, ' ').trim();
    if (!what) return 'Give a request or a spec.';
    const count = helpers === undefined ? '' : `helpers ${helpers}`;
    const line = ['/build', auto && 'auto', until && `until ${until}`, count, what].filter(Boolean).join(' ');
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
