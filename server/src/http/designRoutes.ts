import { z } from 'zod';
import type { SketchAct } from '../../../shared/board/sketch.js';
import { errText } from '../../../shared/util.js';
import { DESIGN_STATES } from '../../../shared/build/design.js';
import type { DesignAct, PlanAct } from '../../../shared/protocol.js';
import { failed } from '../../../shared/node/json.js';
import { onBattery } from '../integrations/battery.js';
import { designFile, designView } from '../session/build/design/designFiles.js';
import { newestPlan, planView, readPlan } from '../session/build/plan/planFiles.js';
import { entry, type Ctx, type Entry, type RouteDeps } from './routeTypes.js';

const MAX_TEXT = 10_000;
const MAX_NOTES = 50;

const screen = z.string().max(200);
const at = { screen, version: z.number().int().min(1) };
const percent = z.number().min(0).max(100);
const notes = z
  .array(
    z.object({
      state: z.enum(DESIGN_STATES),
      x: percent,
      y: percent,
      under: z.string().max(500),
      text: z.string().trim().min(1).max(MAX_TEXT),
      view: z.string().max(500).optional(),
    }),
  )
  .max(MAX_NOTES);
const act: z.ZodType<DesignAct> = z.discriminatedUnion('op', [
  z.object({ op: z.literal('path'), path: z.enum(['design', 'picture', 'none']) }),
  z.object({ op: z.literal('show'), ...at }),
  z.object({ op: z.literal('notes'), ...at, notes }),
  z.object({ op: z.literal('send'), ...at, text: z.string().max(MAX_TEXT), notes: notes.optional() }),
  z.object({ op: z.literal('approve'), ...at }),
  z.object({ op: z.literal('accept'), screen }),
  z.object({ op: z.literal('back'), screen, text: z.string().max(MAX_TEXT) }),
]);

// HH:MM
export const clock = z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/);

const planAct: z.ZodType<PlanAct> = z.discriminatedUnion('op', [
  z.object({ op: z.literal('choose'), choice: z.string().max(200), option: z.string().max(200) }),
  z.object({
    op: z.literal('change'),
    part: z.string().max(200).optional(),
    screen: screen.optional(),
    text: z.string().max(MAX_TEXT),
    notes: notes.optional(),
  }),
  z.object({ op: z.literal('notes'), ...at, notes }),
  z.object({
    op: z.literal('settle'),
    question: z.string().max(200),
    answer: z.string().trim().min(1).max(MAX_TEXT),
  }),
  z.object({
    op: z.literal('approve'),
    rev: z.string().max(100),
    night: z.object({ until: clock, more: z.string().trim().min(1).max(MAX_TEXT).optional() }).optional(),
  }),
]);

const sketch = { card: z.string().min(1), slug: z.string().max(200), screen };
export const sketchBody: z.ZodType<{ card: string } & SketchAct> = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('change'),
    ...sketch,
    text: z.string().max(MAX_TEXT),
    version: z.number().int().min(1).optional(),
    notes: notes.optional(),
  }),
  z.object({ op: z.literal('newest'), ...sketch, version: z.number().int().min(1) }),
  z.object({ op: z.literal('draw'), card: z.string().min(1), text: z.string().trim().min(1).max(MAX_TEXT) }),
]);

// The file comes from an agent, so it runs no script and loads nothing, also when it is opened by itself.
const GUARD = {
  'content-security-policy':
    "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'",
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-cache',
};

// One file of a design by its `name` in the query.
export const designReply = (cwd: string, slug: string, url: URL) =>
  fileReply(designFile(cwd, slug, url.searchParams.get('name') ?? ''));

export function fileReply(got: ReturnType<typeof designFile>) {
  if ('problem' in got) return failed(404, got.problem);
  return new Response(new Uint8Array(got.data), { headers: { ...GUARD, 'content-type': got.type } });
}

export function designRoutes(d: RouteDeps): Record<string, Entry<Ctx>> {
  // The named chat only: another chat's design is never shown or approved in its place.
  const of = (url: URL) => {
    const chat = d.chats().get(url.searchParams.get('chat') ?? '');
    const run = d
      .runs()
      .filter((r) => r.kind === 'build' && r.chatId === chat?.id)
      .at(-1);
    return { chat, run, cwd: run?.cwd ?? chat?.cwd ?? '' };
  };
  const planOf = (url: URL) => {
    const chat = d.chats().get(url.searchParams.get('chat') ?? '');
    const sessions = [chat?.firstSession, chat?.sessionId].filter(Boolean);
    const slug = url.searchParams.get('slug');
    const cwd = chat?.cwd ?? '';
    const named = slug === null ? newestPlan(cwd, sessions) : readPlan(cwd, slug);
    return { chat, cwd, plan: named && sessions.includes(named.chat) ? named : null };
  };
  return {
    'GET /api/build/plan': entry(async ({ url }) => {
      const { chat, plan, cwd } = planOf(url);
      if (!chat) return failed(404, 'That chat is gone, reopen it');
      if (!plan) return null;
      const battery = !plan.started && (await onBattery());
      return { ...planView(cwd, plan), ...(battery && { battery }) };
    }),
    'GET /api/build/plan/file': entry(({ url }) => {
      const { plan, cwd } = planOf(url);
      return plan ? designReply(cwd, plan.plan.slug, url) : failed(404, 'This chat has no such plan');
    }),
    'POST /api/build/plan': entry(async ({ url, body }) => {
      const chat = d.chats().get(url.searchParams.get('chat') ?? '');
      if (!chat) return failed(404, 'That chat is gone, reopen it');
      try {
        await d.host.req({ op: 'plan', id: chat.id, slug: url.searchParams.get('slug') ?? '', act: body });
      } catch (err) {
        return failed(409, errText(err));
      }
      return { ok: true };
    }, planAct),
    'GET /api/build/design': entry(({ url }) => {
      const { chat, run, cwd } = of(url);
      if (!chat) return failed(404, 'That chat is gone, reopen it');
      return run ? designView(cwd, run) : null;
    }),
    'GET /api/build/design/file': entry(({ url }) => {
      const { run, cwd } = of(url);
      if (!run?.design) return failed(404, 'This chat has no build with a design');
      return designReply(cwd, run.design.slug, url);
    }),
    'POST /api/build/design': entry(async ({ url, body }) => {
      const { chat } = of(url);
      if (!chat) return failed(404, 'That chat is gone, reopen it');
      try {
        await d.host.req({ op: 'design', id: chat.id, act: body });
      } catch (err) {
        return failed(409, errText(err));
      }
      return { ok: true };
    }, act),
  };
}
