import { z } from 'zod';
import { errText } from '../../../shared/util.js';
import { failed } from '../../../shared/node/json.js';
import { removeMemory, restoreMemory, saveMemory } from '../agent/memory.js';
import { chatFolders, folderDirs, folderMemory, memoryFolders } from '../agent/memoryFolders.js';
import { provider } from '../agent/registry.js';
import { currentChat, entry, type Ctx, type Entry, type RouteDeps } from './routeTypes.js';

const refused = (err: unknown) => failed(400, errText(err));

// The memory files of a chat, or with `folder` those of a folder a chat ran in, which needs no open chat.
export function memoryRoutes(d: Pick<RouteDeps, 'chats' | 'lastViewed'>): Record<string, Entry<Ctx>> {
  const known = () => chatFolders([...d.chats().values()].map((c) => c.cwd));
  const scope = async (url: URL) => {
    const folder = url.searchParams.get('folder');
    if (folder !== null) {
      if (!(await known()).includes(folder)) return failed(400, 'No chat has used this folder');
      return { files: () => folderMemory(folder), dirs: () => folderDirs(folder) };
    }
    const chat = currentChat(d, url);
    if (!chat) return failed(503, 'The agent host is starting');
    const of = provider(chat.provider ?? 'claude');
    return { files: () => of.memory(chat.cwd), dirs: () => of.memoryDirs(chat.cwd) };
  };
  return {
    'GET /api/memory/folders': entry(async () => memoryFolders(await known())),
    'ANY /api/memory': entry(async ({ url }) => {
      const s = await scope(url);
      return 'files' in s ? s.files() : s;
    }),
    'POST /api/memory/save': entry(
      async ({ url, body }) => {
        const s = await scope(url);
        return 'files' in s ? saveMemory(await s.files(), body.path, body.text).catch(refused) : s;
      },
      z.object({ path: z.string(), text: z.string() }),
    ),
    'POST /api/memory/remove': entry(
      async ({ url, body }) => {
        const s = await scope(url);
        return 'files' in s ? removeMemory(await s.files(), body.path).catch(refused) : s;
      },
      z.object({ path: z.string() }),
    ),
    'POST /api/memory/restore': entry(
      async ({ url, body }) => {
        const s = await scope(url);
        return 'files' in s ? restoreMemory(s.dirs(), body.path, body.raw, body.lines).catch(refused) : s;
      },
      z.object({ path: z.string(), raw: z.string(), lines: z.array(z.string()) }),
    ),
  };
}
