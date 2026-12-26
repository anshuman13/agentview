import path from 'node:path';
import { errText } from '../../../shared/util.js';
import { z } from 'zod';
import { closeTerminal, createTerminal, listTerminals } from '../workspace/terminal.js';
import { openInChrome } from '../chrome/chrome.js';
import { provider } from '../agent/registry.js';
import {
  deleteSketch,
  listDir,
  listFiles,
  listSketches,
  renameSketch,
  readFileWithOriginal,
  readImage,
  writeFileText,
} from '../workspace/files.js';
import { github } from '../integrations/github.js';
import { pullFolder } from '../integrations/pullFolder.js';
import { attention, refreshAttention } from '../integrations/attention.js';
import { findingsOf, getFindings } from '../session/build/findings.js';
import { deployRoute } from '../integrations/deploy.js';
import { deployUrl } from '../settings.js';
import { gitRoute } from '../workspace/git.js';
import { historyRoute } from '../workspace/history/route.js';
import { formatFile, listFormatters } from '../workspace/language/format.js';
import { safeResolve } from '../workspace/paths.js';
import { keepingCopy } from '../workspace/undone.js';
import { createPath, deletePath, renamePath } from '../workspace/fileOps.js';
import { tsRequest } from '../workspace/language/tsserver.js';
import { PY_FILE, pyRequest } from '../workspace/language/pyright.js';
import { searchFiles, searchOptions, searchPlaces } from '../workspace/search.js';
import type { ClientMessage } from '../../../shared/protocol.js';
import { failed } from '../../../shared/node/json.js';
import { readBody } from '../../../shared/node/http.js';
import type { FindingAnswer } from '../host/findings/answer.js';
import { isPhone } from '../presence.js';
import { latestOf } from '../agent/subChats.js';
import { currentChat, entry, type ChatCtx, type Ctx, type Entry, type Prefix, type RouteDeps } from './routeTypes.js';

const MAX_FILE_BODY = 5_000_000;

// The stream and commands work with no chat open: a new chat is opened through them.
// Every ClientMessage type, so tsc fails when one is added to the protocol and not here. The handler checks the fields.
const COMMANDS: Record<ClientMessage['type'], true> = {
  prompt: true,
  queue: true,
  send_now: true,
  unqueue: true,
  unqueue_all: true,
  requeue: true,
  change_queued: true,
  steer: true,
  answer: true,
  permission: true,
  later: true,
  allow_blocked: true,
  set_model: true,
  set_effort: true,
  set_output_style: true,
  set_account: true,
  set_permission_mode: true,
  set_review: true,
  set_dirs: true,
  review: true,
  bring_back: true,
  run: true,
  comments: true,
  interrupt: true,
  rewind: true,
  undo_rewind: true,
  stop_task: true,
  clear_shells: true,
  view: true,
  retry: true,
  close: true,
  open_session: true,
  new_session: true,
  mcp_status: true,
  phone_alarm_result: true,
  look_at_page_result: true,
  usage: true,
  context_usage: true,
  mcp_reconnect: true,
  mcp_toggle: true,
  restart: true,
};
// A picture of the open page is 2 MB before base64.
const MAX_COMMAND = 3_000_000;
// What an app sends by itself to answer a question of an agent.
export const APP_ANSWERS = new Set<ClientMessage['type']>(['phone_alarm_result', 'look_at_page_result']);
const commandBody = z.looseObject({
  type: z.string().refine((t) => Object.hasOwn(COMMANDS, t), 'Unknown command'),
});

export function streamRoutes(d: RouteDeps): Record<string, Entry<Ctx>> {
  const current = (url: URL) => currentChat(d, url);
  return {
    'ANY /api/events': entry(async ({ req, url }) => {
      // Any session of a chat split by /clear stands for its latest sub-chat.
      const session = url.searchParams.get('session');
      if (session) url.searchParams.set('session', await latestOf(session));
      const asked =
        (session && d.bySession(url.searchParams.get('session'))) ||
        (d.chats().has(url.searchParams.get('chat') ?? '') ? (url.searchParams.get('chat') ?? undefined) : undefined);
      return d.openEvents(req, url, asked ?? current(url)?.id ?? '', Boolean(asked));
    }),
    'POST /api/cmd': entry(
      async ({ req, url, body }) => {
        const msg = body as ClientMessage;
        const client = d.streams.get(url.searchParams.get('cid') ?? '');
        if (
          !client &&
          !d.chats().has(url.searchParams.get('chat') ?? '') &&
          msg.type !== 'new_session' &&
          !APP_ANSWERS.has(msg.type)
        )
          return failed(409, 'No stream for this command');
        const taken = d.handleCommand(
          client ?? {
            send: () => undefined,
            sendRaw: () => undefined,
            view: current(url)?.id ?? '',
            phone: isPhone(url.searchParams.get('client'), req.headers.get('user-agent') ?? undefined),
            app: false,
            readOnly: false,
            opened: 0,
            used: 0,
          },
          msg,
          url.searchParams.get('chat') || undefined,
        );
        try {
          await taken;
        } catch (err) {
          const text = errText(err);
          // Only a host that is away is worth sending the same again to.
          return failed(text.startsWith('The agent host') ? 503 : 409, text);
        }
        return { ok: true };
      },
      commandBody,
      MAX_COMMAND,
    ),
  };
}

export function chatSessionRoutes(d: RouteDeps): Record<string, Entry<ChatCtx>> {
  const finding = (action: FindingAnswer): Entry<ChatCtx> =>
    entry(
      async ({ body: { target = 'local', key }, chat }) => {
        try {
          return await d.host.req({ op: 'finding', id: chat.id, action, target, key });
        } catch (err) {
          return failed(409, errText(err));
        }
      },
      z.object({ target: z.string().optional(), key: z.string().optional() }),
    );
  return {
    'ANY /api/chat/events': entry(async ({ url, chat }) => {
      const limit = parseInt(url.searchParams.get('limit') ?? '', 10);
      const around = url.searchParams.get('around');
      const after = url.searchParams.get('after');
      try {
        if (around) return await d.host.req({ op: 'events_around', id: chat.id, around });
        if (after) return await d.host.req({ op: 'events_after', id: chat.id, after });
        return await d.host.req({
          op: 'events_before',
          id: chat.id,
          before: url.searchParams.get('before') ?? '',
          ...(!Number.isNaN(limit) && { limit }),
        });
      } catch (err) {
        return failed(404, errText(err));
      }
    }),
    'GET /api/chat/find': entry(({ url, chat }) =>
      d.host.req({ op: 'find', id: chat.id, query: url.searchParams.get('q') ?? '' }),
    ),
    'GET /api/chat/days': entry(({ url, chat }) =>
      d.host.req({ op: 'days', id: chat.id, zone: url.searchParams.get('zone') ?? undefined }),
    ),
    'GET /api/chat/work': entry(({ chat }) => d.host.req({ op: 'work', id: chat.id })),
    'GET /api/chat/work/page': entry(async ({ url, chat }) => {
      const before = url.searchParams.get('before') ?? '';
      const row = url.searchParams.get('id') ?? '';
      const page = await d.host.req({ op: 'work_page', id: chat.id, row, ...(before && { before }) });
      return page ?? failed(404, 'This piece of work is gone');
    }),
    'ANY /api/chat/build-flow': entry(async ({ chat }) => {
      try {
        return await d.host.req({ op: 'build_flow', id: chat.id });
      } catch (err) {
        return failed(404, errText(err));
      }
    }),
    'ANY /api/state': entry(({ url, chat }) => {
      const limit = parseInt(url.searchParams.get('limit') ?? '', 10);
      return d.host.req({ op: 'state', id: chat.id, ...(!Number.isNaN(limit) && { limit }) });
    }),
    // Which chat wrote the file at the time it has now; null when none did.
    'GET /api/file/writer': entry(({ url, chat }) =>
      d.host.req({
        op: 'wrote',
        file: path.resolve(codeDir(chat), url.searchParams.get('path') ?? ''),
        mtime: Number(url.searchParams.get('mtime')),
      }),
    ),
    'ANY /api/rewind/preview': entry(({ url, chat }) =>
      d.host.req({ op: 'rewind_preview', id: chat.id, prompt: url.searchParams.get('id') ?? '' }),
    ),
    // The files that changed since the changes of a review were undone.
    'GET /api/review/changed': entry(({ url, chat }) =>
      d.host.req({ op: 'changed_since', id: chat.id, review: url.searchParams.get('id') ?? '' }),
    ),
    'ANY /api/attention': entry(({ url, chat }) =>
      url.searchParams.has('fresh') ? refreshAttention(d.attentionSources([chat.cwd])) : attention(),
    ),
    'ANY /api/findings': entry(({ url, chat }) =>
      getFindings(chat.cwd, url.searchParams.get('target') ?? 'local', chat),
    ),
    // The last review this chat did, null without one.
    'GET /api/findings/chat': entry(({ chat }) => findingsOf(chat.cwd, chat)),
    'POST /api/findings/dismiss': finding('leave'),
    'POST /api/findings/restore': finding('back'),
    // Tells the chat to fix one, or all that wait.
    'POST /api/findings/fix': finding('fix'),
  };
}

export function chatFileRoutes(): Record<string, Entry<ChatCtx>> {
  return {
    'POST /api/terms': entry(({ chat }) => createTerminal(chat.id, codeDir(chat))),
    'DELETE /api/terms': entry(({ url }) => closeTerminal(url.searchParams.get('id') ?? '')),
    'ANY /api/terms': entry(({ chat }) => listTerminals(chat.id, codeDir(chat))),
    'POST /api/sketches/rename': entry(({ url, chat }) =>
      renameSketch(chat.cwd, url.searchParams.get('name') ?? '', url.searchParams.get('to') ?? ''),
    ),
    'DELETE /api/sketches': entry(({ url, chat }) => deleteSketch(chat.cwd, url.searchParams.get('name') ?? '')),
    'ANY /api/sketches': entry(({ chat }) => listSketches(chat.cwd)),
    'ANY /api/files': entry(({ chat }) => listFiles(codeDir(chat))),
    'ANY /api/search': entry(({ url, chat }) =>
      searchFiles(codeDir(chat), url.searchParams.get('q') ?? '', searchOptions(url.searchParams)),
    ),
    'GET /api/search/places': entry(({ url, chat }) =>
      searchPlaces(codeDir(chat), url.searchParams.get('q') ?? '', searchOptions(url.searchParams)),
    ),
    'ANY /api/dir': entry(({ url, chat }) => listDir(codeDir(chat), url.searchParams.get('path') ?? '')),
    'POST /api/fs/create': entry(
      ({ body, chat }) => createPath(codeDir(chat), body.path, !!body.dir),
      z.object({ path: z.string().min(1), dir: z.boolean().optional() }),
    ),
    'POST /api/fs/rename': entry(
      ({ body, chat }) => renamePath(codeDir(chat), body.from, body.to),
      z.object({ from: z.string().min(1), to: z.string().min(1) }),
    ),
    'POST /api/fs/delete': entry(
      ({ body, chat }) => deletePath(codeDir(chat), body.path),
      z.object({ path: z.string().min(1) }),
    ),
    'PUT /api/file': entry(async ({ req, url, chat }) => {
      const q = url.searchParams;
      const [dir, file, text] = [codeDir(chat), q.get('path') ?? '', await readBody(req, MAX_FILE_BODY)];
      const opts = { mtime: Number(q.get('mtime')) || undefined, force: q.has('force'), encoding: q.get('encoding') };
      const save = () => writeFileText(dir, file, text, opts);
      // The save takes a change back, so what it takes away is kept.
      let r: Awaited<ReturnType<typeof save>> | undefined;
      const undone = q.has('undo')
        ? await keepingCopy(dir, [path.relative(dir, safeResolve(dir, file))], async () => {
            // A throw here would put the copy back over what was written since.
            r = await save();
          })
        : undefined;
      r ??= await save();
      return 'conflict' in r ? failed(409, 'Changed on disk') : (undone ?? r);
    }),
    'POST /api/format': entry(
      ({ body, chat }) =>
        body.list
          ? { formatters: listFormatters(codeDir(chat), body.path) }
          : formatFile(codeDir(chat), body.path, body.text ?? '', body.formatter),
      z.object({
        path: z.string(),
        text: z.string().optional(),
        formatter: z.string().optional(),
        list: z.boolean().optional(),
      }),
    ),
    'POST /api/ts': entry(
      ({ body, chat }) =>
        PY_FILE.test(body.path)
          ? pyRequest(
              codeDir(chat),
              body.path,
              body.text,
              body.op,
              body.pos,
              body.name,
              body.others,
              body.entry,
              body.end,
              body.item,
            )
          : tsRequest(
              codeDir(chat),
              body.path,
              body.text,
              body.op,
              body.pos,
              body.entry,
              body.name,
              body.others,
              body.end,
              body.item,
              body.refactor,
              body.paste,
            ),
      z.object({
        path: z.string(),
        text: z.string(),
        op: z.enum([
          'quickinfo',
          'definition',
          'typeDefinition',
          'implementation',
          'highlights',
          'linkedEditing',
          'references',
          'diagnostics',
          'projectDiagnostics',
          'completions',
          'completionDetails',
          'rename',
          'codeFixes',
          'organizeImports',
          'fixAll',
          'signatureHelp',
          'navtree',
          'navto',
          'fileRename',
          'inlayHints',
          'semanticTokens',
          'callHierarchy',
          'callsIncoming',
          'callsOutgoing',
          'refactors',
          'refactorEdits',
          'preparePasteEdits',
          'pasteEdits',
          'sourceDefinition',
          'fileReferences',
          'restart',
        ]),
        paste: z
          .object({
            text: z.string(),
            from: z
              .object({
                path: z.string(),
                line: z.number().int().min(1),
                col: z.number().int().min(1),
                endLine: z.number().int().min(1),
                endCol: z.number().int().min(1),
              })
              .optional(),
          })
          .optional(),
        refactor: z.object({ refactor: z.string(), action: z.string() }).optional(),
        item: z.object({ path: z.string(), line: z.number().int().min(1), col: z.number().int().min(1) }).optional(),
        name: z.string().min(1).optional(),
        pos: z.number().int().min(0).optional(),
        end: z.number().int().min(0).optional(),
        entry: z.object({ name: z.string(), source: z.string().optional(), data: z.unknown().optional() }).optional(),
        others: z
          .array(z.object({ path: z.string(), text: z.string() }))
          .max(200)
          .optional(),
      }),
    ),
    'ANY /api/file': entry(({ url, chat }) =>
      readFileWithOriginal(codeDir(chat), url.searchParams.get('path') ?? '', url.searchParams.get('encoding')),
    ),
    'ANY /api/image': entry(async ({ url, chat }) => {
      const img = await readImage(codeDir(chat), url.searchParams.get('path') ?? '');
      return new Response(img.body, {
        headers: {
          'content-type': img.type,
          'cache-control': 'no-cache',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
          'x-content-type-options': 'nosniff',
        },
      });
    }),
  };
}

const codeDir = (chat: ChatCtx['chat']) => chat.workDir ?? chat.cwd;

const mcpOf = (chat: ChatCtx['chat']) => provider(chat.provider ?? 'claude').mcp;

export function chatMcpRoutes(d: RouteDeps): Record<string, Entry<ChatCtx>> {
  return {
    'ANY /api/mcp/config': entry(({ chat }) => mcpOf(chat).config(chat.cwd)),
    'POST /api/mcp/add': entry(async ({ url, chat }) => {
      const name = url.searchParams.get('name') ?? '';
      if (!(await mcpOf(chat).def(chat.cwd, name))) return failed(404, `${name} is not in your MCP config`);
      return d.host.req({ op: 'mcp_add', id: chat.id, name });
    }),
    'POST /api/mcp/login': entry(async ({ url, chat }) => {
      const r = await d.host.req<{ authUrl?: string }>({
        op: 'mcp_login',
        id: chat.id,
        name: url.searchParams.get('name') ?? '',
      });
      if (r.authUrl) openInChrome(r.authUrl);
      return r;
    }),
    'ANY /api/mcp/probe': entry(({ url, chat }) => mcpOf(chat).probe(chat.cwd, url.searchParams.has('refresh'))),
  };
}

export const chatPrefixes: Prefix<ChatCtx>[] = [
  {
    prefix: '/api/git/',
    run: ({ url, chat, body }) => {
      const b = body as Record<string, unknown> | null;
      const route = url.pathname.slice(9);
      return (
        historyRoute(codeDir(chat), route, url.searchParams, b) ?? gitRoute(codeDir(chat), route, url.searchParams, b)
      );
    },
    body: 'POST',
  },
  {
    prefix: '/api/gh/',
    run: ({ req, method, url, chat }) => github(chat.cwd, method, url, () => readBody(req), pullFolder),
  },
  {
    prefix: '/api/deploy/',
    run: ({ req, method, url, chat }) =>
      deployUrl() ? deployRoute(chat.cwd, method, url, () => readBody(req)) : failed(404, 'Deploy is not set up'),
  },
];
