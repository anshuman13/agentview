import { stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { onDisk } from '../../workspace/mekk.js';
import { defineTool } from './tool.js';

export const OPEN_FILE_RULES =
  "To show the user a file you wrote, rendered or want them to read, call mcp__agentview__open_file: it opens in Mekk's editor on the user's screen, wherever they are signed in. Never open files with open, TextEdit or another Mac app, and do not paste a whole file into the reply.";

export const openFileTool = defineTool({
  name: 'open_file',
  description:
    "Open a file in Mekk's editor pane on the user's screen, at a line if given. The path is relative to the chat's folder or absolute (outside the folder too). On the phone it shows as a card the user taps.",
  schema: {
    path: z.string(),
    line: z.number().int().positive().optional(),
  },
  async handler({ path: p, line }, { cwd, host }) {
    // biome-ignore lint/style/noProcessEnv: expands ~ in a path the agent gave
    const abs = onDisk(path.resolve(cwd, p.replace(/^~(?=\/|$)/, process.env.HOME ?? '~')));
    const s = await stat(abs).catch(() => null);
    if (!s?.isFile()) return `No file at ${abs}`;
    const rel = path.relative(cwd, abs);
    const shown = rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : abs;
    host.openFile(shown, line);
    return `Opened ${shown} in the editor`;
  },
});
