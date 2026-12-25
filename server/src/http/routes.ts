import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { errText } from '../../../shared/util.js';
import { log } from '../log.js';
import { z } from 'zod';
import { BadRequest, parseObject, readBody, NotFound } from '../../../shared/node/http.js';
import { memoryRoutes } from './memoryRoutes.js';
import { chatFileRoutes, chatMcpRoutes, chatPrefixes, chatSessionRoutes, streamRoutes } from './chatRoutes.js';
import { openPrefixes, sessionRoutes, systemRoutes, workspaceRoutes } from './openRoutes.js';
import { buildRoutes } from './buildRoutes.js';
import { designRoutes } from './designRoutes.js';
import { runRoutes } from './runRoutes.js';
import { travelRoutes } from './travelRoutes.js';
import { financeRoutes } from './financeRoutes.js';
import { diagramRoutes } from './diagram/diagram.js';
import {
  currentChat,
  goneChat,
  type Ctx,
  type Entry,
  type Prefix,
  type RouteReply,
  type RouteDeps,
} from './routeTypes.js';

export type { RouteDeps };

const gz = promisify(gzip);

const isReply = (v: unknown): v is RouteReply =>
  typeof v === 'object' && v !== null && 'status' in v && ('body' in v || 'text' in v);

function parseWith(schema: z.ZodType, raw: string) {
  const r = schema.safeParse(parseObject(raw));
  if (!r.success) throw new BadRequest(z.prettifyError(r.error));
  return r.data;
}

async function bodyOf({ body, max }: Pick<Entry<Ctx>, 'body' | 'max'>, req: Request) {
  if (body instanceof z.ZodType) return parseWith(body, await readBody(req, max));
  if (body === true || body === req.method) return parseObject(await readBody(req, max));
  return null;
}

export function writers(req: Request) {
  const jsonText = async (text: string, code = 200) => {
    if (text.length < 1024 || !/\bgzip\b/.test(req.headers.get('accept-encoding') ?? ''))
      return new Response(text, { status: code, headers: { 'content-type': 'application/json' } });
    return new Response(await gz(text), {
      status: code,
      headers: { 'content-type': 'application/json', 'content-encoding': 'gzip', vary: 'accept-encoding, origin' },
    });
  };
  const json = (body: unknown, code = 200) => jsonText(JSON.stringify(body), code);
  return { json, jsonText };
}

function find<C>(table: Record<string, Entry<C>>, prefixes: Prefix<C>[], method: string, path: string) {
  return table[`${method} ${path}`] ?? table[`ANY ${path}`] ?? prefixes.find((p) => path.startsWith(p.prefix));
}

const errorStatus = (err: unknown) => (err instanceof BadRequest || err instanceof NotFound ? err.status : 500);

async function runEntry<C extends Ctx>(e: Entry<C>, c: C, req: Request, w: ReturnType<typeof writers>) {
  c.body = await bodyOf(e, req);
  const out = await e.run(c);
  if (out instanceof Response) return out;
  if (!isReply(out)) return w.json(out);
  return 'text' in out ? w.jsonText(out.text, out.status) : w.json(out.body, out.status);
}

export function createRoutes(d: RouteDeps) {
  const open = {
    ...sessionRoutes(d),
    ...workspaceRoutes(d),
    ...runRoutes(d),
    ...buildRoutes(d),
    ...designRoutes(d),
    ...travelRoutes(),
    ...financeRoutes(),
    ...diagramRoutes(),
    ...systemRoutes(d),
    ...streamRoutes(d),
    ...memoryRoutes(d),
  };
  const chatRoutes = { ...chatSessionRoutes(d), ...chatFileRoutes(), ...chatMcpRoutes(d) };

  async function dispatch(req: Request, url: URL, ip: string): Promise<Response> {
    const { json, jsonText } = writers(req);
    const method = req.method;
    try {
      const ctx: Ctx = { req, ip, url, method, body: null };
      const run = <C extends Ctx>(e: Entry<C>, c: C) => runEntry(e, c, req, { json, jsonText });
      const free = find(open, openPrefixes, method, url.pathname);
      if (free) return await run(free, ctx);
      if (!url.pathname.startsWith('/api/'))
        return new Response('Mekk server: open the desktop or phone app.\n', { status: 404 });
      if (goneChat(d, url, method)) return await json({ error: 'That chat is gone, reopen it' }, 404);
      const chat = currentChat(d, url);
      if (!chat) return await json({ error: 'The agent host is starting' }, 503);
      const mine = find(chatRoutes, chatPrefixes, method, url.pathname);
      if (mine) return await run(mine, { ...ctx, chat });
      return await json({ error: 'Not found' }, 404);
    } catch (err) {
      const status = errorStatus(err);
      if (status === 500) log('http', `${method} ${url.pathname} failed`, err);
      return json({ error: errText(err) }, status);
    }
  }

  return { dispatch };
}
