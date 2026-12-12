import { errText } from '../../../shared/util.js';
import { z } from 'zod';
import { closeTerminal, createTerminal, listTerminals } from '../workspace/terminal.js';
import { openInChrome } from '../chrome/chrome.js';
import { provider } from '../agent/registry.js';
import { removeMemory, restoreMemory, saveMemory } from '../agent/memory.js';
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
import { attention, dismissAttention, refreshAttention } from '../integrations/attention.js';
import { dismissFinding, getFindings } from '../session/build/findings.js';
import { deployRoute } from '../integrations/deploy.js';
import { deployUrl } from '../settings.js';
import { gitRoute } from '../workspace/git.js';
import { historyRoute } from '../workspace/history/route.js';
import { listDevServers } from '../workspace/devServers.js';
import { formatFile, listFormatters } from '../workspace/language/format.js';
import { lintFile } from '../workspace/language/lint.js';
import { lintRule } from '../workspace/language/lintRule.js';
import { createPath, deletePath, renamePath } from '../workspace/fileOps.js';
import { tsRequest } from '../workspace/language/tsserver.js';
import { cssVarIndex } from '../workspace/language/cssVars.js';
import { readJsonSchema } from '../workspace/language/jsonSchema.js';
import { PY_FILE, pyRequest } from '../workspace/language/pyright.js';
import { projectSnippets } from '../workspace/language/snippets.js';
import { editorConfig } from '../workspace/editorConfig.js';
import { localHistory } from '../workspace/localHistory.js';
import { searchFiles, searchOptions } from '../workspace/search.js';
import type { ClientMessage, LintDiagnostic } from '../../../shared/protocol.js';
import { failed } from '../../../shared/node/json.js';
import { readBody } from '../../../shared/node/http.js';
import { isPhone } from '../presence.js';
import { latestOf } from '../session/build/subChats.js';
import { currentChat, entry, type ChatCtx, type Ctx, type Entry, type Prefix, type RouteDeps } from './routeTypes.js';

const MAX_FILE_BODY = 5_000_000;

const refused = (err: unknown) => failed(400, errText(err));

// The stream and commands work with no chat open: a new chat is opened through them.
// Every ClientMessage type, so tsc fails when one is added to the protocol and not here. The handler checks the fields.
const COMMANDS: Record<ClientMessage['type'], true> = {
  prompt: true,
  queue: true,
  send_now: true,
  steer: true,
  answer: true,
  permission: true,
  allow_blocked: true,
  set_model: true,
  set_effort: true,
  set_output_style: true,
  set_account: true,
  set_permission_mode: true,
  set_review: true,
  set_dirs: true,
  review: true,
  run: true,
  tries_send: true,
  tries_keep: true,
  interrupt: true,
  rewind: true,
  stop_task: true,
  clear_shells: true,
  view: true,
  retry: true,
  close: true,
  open_session: true,
  new_session: true,
  mcp_status: true,
  phone_alarm_result: true,
  usage: true,
  context_usage: true,
  mcp_reconnect: true,
  mcp_toggle: true,
  restart: true,
};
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
    'POST /api/cmd': entry(({ req, url, body }) => {
      const msg = body as ClientMessage;
      const client = d.streams.get(url.searchParams.get('cid') ?? '');
      if (
        !client &&
        !d.chats().has(url.searchParams.get('chat') ?? '') &&
        msg.type !== 'new_session' &&
        msg.type !== 'phone_alarm_result'
      )
        return failed(409, 'No stream for this command');
      d.handleCommand(
        client ?? {
          send: () => undefined,
          sendRaw: () => undefined,
          view: current(url)?.id ?? '',
          phone: isPhone(url.searchParams.get('client'), req.headers.get('user-agent') ?? undefined),
          app: false,
          readOnly: false,
          opened: 0,
        },
        msg,
        url.searchParams.get('chat') || undefined,
      );
      return { ok: true };
    }, commandBody),
  };
}

export function chatSessionRoutes(d: RouteDeps): Record<string, Entry<ChatCtx>> {
  return {
    'ANY /api/chat/events': entry(async ({ url, chat }) => {
      const limit = parseInt(url.searchParams.get('limit') ?? '', 10);
      try {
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
    'ANY /api/state': entry(({ url, chat }) => {
      const limit = parseInt(url.searchParams.get('limit') ?? '', 10);
      return d.host.req({ op: 'state', id: chat.id, ...(!Number.isNaN(limit) && { limit }) });
    }),
    'ANY /api/rewind/preview': entry(({ url, chat }) =>
      d.host.req({ op: 'rewind_preview', id: chat.id, prompt: url.searchParams.get('id') ?? '' }),
    ),
    'ANY /api/attention': entry(({ url, chat }) =>
      url.searchParams.has('fresh') ? refreshAttention(d.attentionSources([chat.cwd])) : attention(),
    ),
    'ANY /api/memory': entry(({ chat }) => provider(chat.provider ?? 'claude').memory(chat.cwd)),
    'POST /api/memory/save': entry(
      async ({ body, chat }) => {
        return saveMemory(await provider(chat.provider ?? 'claude').memory(chat.cwd), body.path, body.text).catch(
          refused,
        );
      },
      z.object({ path: z.string(), text: z.string() }),
    ),
    'POST /api/memory/remove': entry(
      async ({ body, chat }) => {
        return removeMemory(await provider(chat.provider ?? 'claude').memory(chat.cwd), body.path).catch(refused);
      },
      z.object({ path: z.string() }),
    ),
    'POST /api/memory/restore': entry(
      ({ body, chat }) => {
        const { path: file, raw, lines } = body;
        return restoreMemory(provider(chat.provider ?? 'claude').memoryDirs(chat.cwd), file, raw, lines).catch(refused);
      },
      z.object({ path: z.string(), raw: z.string(), lines: z.array(z.string()) }),
    ),
    'ANY /api/dev-servers': entry(({ chat }) => listDevServers(chat.cwd)),
    'ANY /api/findings': entry(({ url, chat }) => getFindings(chat.cwd, url.searchParams.get('target') ?? 'local')),
    'POST /api/findings/dismiss': entry(
      ({ body, chat }) => dismissFinding(chat.cwd, body.target ?? 'local', body.key ?? ''),
      z.object({ target: z.string().optional(), key: z.string().optional() }),
    ),
    'POST /api/attention/dismiss': entry(({ body }) => dismissAttention(body.id), z.object({ id: z.string() })),
    'POST /api/attention/ask': entry(
      async ({ body, chat }) => {
        const item = attention().find((it) => it.id === body.id);
        if (!item) throw new Error('That item is gone');
        return { id: await d.host.req<string>({ op: 'ask', cwd: item.cwd, prompt: item.prompt, from: chat.id }) };
      },
      z.object({ id: z.string() }),
    ),
  };
}

export function chatFileRoutes(): Record<string, Entry<ChatCtx>> {
  return {
    'POST /api/terms': entry(({ chat }) => createTerminal(chat.id, codeDir(chat))),
    'DELETE /api/terms': entry(({ url }) => closeTerminal(url.searchParams.get('id') ?? '')),
    'ANY /api/terms': entry(({ chat }) => listTerminals(chat.id)),
    'POST /api/sketches/rename': entry(({ url, chat }) =>
      renameSketch(chat.cwd, url.searchParams.get('name') ?? '', url.searchParams.get('to') ?? ''),
    ),
    'DELETE /api/sketches': entry(({ url, chat }) => deleteSketch(chat.cwd, url.searchParams.get('name') ?? '')),
    'ANY /api/sketches': entry(({ chat }) => listSketches(chat.cwd)),
    'ANY /api/files': entry(({ chat }) => listFiles(codeDir(chat))),
    'ANY /api/css-vars': entry(({ chat }) => cssVarIndex(codeDir(chat))),
    'ANY /api/json-schema': entry(({ url, chat }) =>
      readJsonSchema(codeDir(chat), url.searchParams.get('path') ?? '', url.searchParams.get('ref') ?? ''),
    ),
    'ANY /api/search': entry(({ url, chat }) =>
      searchFiles(codeDir(chat), url.searchParams.get('q') ?? '', searchOptions(url.searchParams)),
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
      const r = await writeFileText(codeDir(chat), q.get('path') ?? '', await readBody(req, MAX_FILE_BODY), {
        mtime: Number(q.get('mtime')) || undefined,
        force: q.has('force'),
        encoding: q.get('encoding'),
        keep: (old) => localHistory.keep(codeDir(chat), q.get('path') ?? '', old, 'save'),
      });
      return 'conflict' in r ? failed(409, 'Changed on disk') : r;
    }),
    'ANY /api/local-history': entry(({ url, chat }) => {
      const q = url.searchParams;
      const id = q.get('id');
      return id
        ? localHistory.read(codeDir(chat), q.get('path') ?? '', id)
        : localHistory.list(codeDir(chat), q.get('path') ?? '').then((entries) => ({ entries }));
    }),
    'POST /api/local-history': entry(
      ({ body, chat }) => localHistory.keep(codeDir(chat), body.path, body.text, 'agent'),
      z.object({ path: z.string().min(1), text: z.string() }),
    ),
    'DELETE /api/local-history': entry(({ url, chat }) =>
      localHistory.remove(codeDir(chat), url.searchParams.get('path') ?? '', url.searchParams.get('id') ?? ''),
    ),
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
    'ANY /api/snippets': entry(({ chat }) => projectSnippets(codeDir(chat))),
    'ANY /api/editor-config': entry(({ url, chat }) => editorConfig(codeDir(chat), url.searchParams.get('path') ?? '')),
    'POST /api/lint': entry(
      ({ body, chat }) => lintFile(codeDir(chat), body.path, body.text),
      z.object({ path: z.string(), text: z.string() }),
    ),
    'POST /api/lint-rule': entry(
      ({ body, chat }) => lintRule(codeDir(chat), body.path, body.text, body.action, body.diagnostic as LintDiagnostic),
      z.object({
        path: z.string(),
        text: z.string(),
        action: z.enum(['fix', 'disable']),
        diagnostic: z
          .object({
            line: z.number(),
            endLine: z.number(),
            rule: z.string(),
            tool: z.enum(['ruff', 'eslint']).optional(),
          })
          .passthrough(),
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
        entry: z.object({ name: z.string(), source: z.string().optional(), data: z.unknown() }).optional(),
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

// File, terminal and git routes follow the worktree the agent moved to.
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
    'POST /api/mcp/call': entry(
      async ({ body, chat }) => {
        const r = await mcpOf(chat).call(chat.cwd, body.server, body.tool, body.args ?? {});
        if ('error' in r && r.status) return failed(r.status, r.error);
        return { status: 'error' in r ? 400 : 200, body: r };
      },
      z.object({ server: z.string(), tool: z.string(), args: z.record(z.string(), z.unknown()).optional() }),
    ),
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
  { prefix: '/api/gh/', run: ({ req, method, url, chat }) => github(chat.cwd, method, url, () => readBody(req)) },
  {
    prefix: '/api/deploy/',
    run: ({ req, method, url, chat }) =>
      deployUrl() ? deployRoute(chat.cwd, method, url, () => readBody(req)) : failed(404, 'Deploy is not set up'),
  },
];
