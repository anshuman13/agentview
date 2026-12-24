import { z } from 'zod';
import { errText } from '../../../shared/util.js';
import { MAX_SET_HELPERS } from '../../../shared/build/build.js';
import type { BuildAct } from '../../../shared/protocol.js';
import { failed } from '../../../shared/node/json.js';
import type { BuildAsk } from '../host/protocol.js';
import { clock, designReply } from './designRoutes.js';
import { entry, type Ctx, type Entry, type RouteDeps } from './routeTypes.js';

const text = z.string().trim().min(1).max(10_000);
const task = z.number().int().min(1);
const screen = z.string().min(1).max(200);
const files = z
  .array(z.string().regex(/^[^`\r\n]{1,500}$/))
  .max(50)
  .optional();
const feature = z.string().min(1).max(200).optional();
const act: z.ZodType<BuildAct> = z.discriminatedUnion('op', [
  z.object({ op: z.literal('answer'), task, text }),
  z.object({ op: z.literal('message'), task, text }),
  z.object({ op: z.literal('check'), line: z.string().max(10_000).optional(), run: z.boolean() }),
  z.object({ op: z.literal('good'), screen }),
  z.object({ op: z.literal('send_back'), screen, text: z.string().max(10_000) }),
  z.object({ op: z.literal('problem'), id: z.string().min(1).max(200), again: z.boolean() }),
  z.object({ op: z.literal('set_aside'), task: task.optional(), feature }),
  z.object({ op: z.literal('remove'), feature: z.string().min(1).max(200) }),
  z.object({ op: z.literal('build_rest') }),
  z.object({ op: z.literal('start_over'), task }),
  z.object({ op: z.literal('add'), text, files }),
  z.object({
    op: z.literal('add_feature'),
    name: z.string().trim().min(1).max(80),
    text,
    tasks: z.array(z.object({ text, files })).min(1).max(50),
  }),
  z.object({ op: z.literal('pause'), now: z.boolean().optional(), feature }),
  z.object({ op: z.literal('resume'), feature }),
  z.object({ op: z.literal('stop') }),
  z.object({
    op: z.literal('set'),
    helpers: z.number().int().min(0).max(MAX_SET_HELPERS).optional(),
    until: clock.nullable().optional(),
    more: text.nullable().optional(),
  }),
]);

const count = (url: URL, name: string) => {
  const n = Number(url.searchParams.get(name) || Number.NaN);
  return Number.isInteger(n) ? n : undefined;
};

// The builds of a chat on the engine; the types say what each answers. Without `run` the one that goes on now.
export function buildRoutes(d: RouteDeps): Record<string, Entry<Ctx>> {
  const ask = async (url: URL, req: BuildAsk, status = 404) => {
    const chat = d.chats().get(url.searchParams.get('chat') ?? '');
    if (!chat) return failed(404, 'That chat is gone, reopen it');
    try {
      return await d.host.req({ op: 'build', id: chat.id, run: url.searchParams.get('run') || undefined, ...req });
    } catch (err) {
      return failed(status, errText(err));
    }
  };
  return {
    'GET /api/build/run': entry(({ url }) => ask(url, { ask: 'view' })),
    'GET /api/build/run/history': entry(({ url }) => ask(url, { ask: 'history' })),
    'GET /api/build/run/task': entry(({ url }) =>
      ask(url, {
        ask: 'transcript',
        task: count(url, 'task') ?? 0,
        try: count(url, 'try'),
        before: url.searchParams.get('before') ?? '',
        limit: count(url, 'limit'),
      }),
    ),
    // A drawing or a real picture of one of its screens.
    'GET /api/build/run/file': entry(async ({ url }) => {
      const at = (await ask(url, { ask: 'design' })) as { cwd: string; slug: string } | ReturnType<typeof failed>;
      return 'slug' in at ? designReply(at.cwd, at.slug, url) : at;
    }),
    'POST /api/build/run': entry(
      async ({ url, body }) => (await ask(url, { ask: 'act', act: body }, 409)) ?? { ok: true },
      act,
    ),
  };
}
