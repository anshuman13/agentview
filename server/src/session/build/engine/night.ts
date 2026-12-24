import { hhmm } from '../../../../../shared/build/build.js';
import type { BuildNightLine } from '../../../../../shared/protocol.js';
import { asking, closing, everyTask, gaveUp, late, liveTry, underway, type Draft } from './draft.js';
import { featuresOf, hasStarted, isDone, madeOf, mayAfterStop, stepsOf } from './features.js';
import type { Limits } from './notBuilt.js';
import type { EngineBuild } from './runner.js';
import { MAX_DRY } from './schedule.js';
import type { Build, EngineFeature, EngineTask, NightEnd, NightLine } from './types.js';

// What happened by the clock in a build with a stop time, by feature. The history has every step of every task.

// What a feature waits for: an answer only you can give, or work that failed.
function waits(b: Build, f: EngineFeature) {
  const mine = [
    ...b.tasks.filter((t) => f.tasks.includes(t.n)),
    ...(b.steps ?? []).filter((s) => s.feature === f.id && s.step !== 'done'),
  ];
  const blocked = mine.filter((t) => t.step === 'blocked');
  if (mine.some((t) => asking(t) || t.n === b.ask?.task) || blocked.some((t) => !gaveUp(t))) return 'asks';
  return blocked.length ? 'failed' : undefined;
}

const reviewed = (b: Build, f: EngineFeature) =>
  stepsOf(b, f.id, 'review').some((s) => s.step === 'done' && !s.out?.problem);

function endOf(d: Draft): NightEnd {
  if (d.b.status === 'stopped') return 'stopped';
  if (d.b.capped) return 'weekly limit';
  if (late(d)) return 'stop time';
  return d.b.more && (d.b.dry ?? 0) >= MAX_DRY ? 'found nothing' : 'nothing left';
}

const isOver = (b: Build) => b.status === 'done' || b.status === 'stopped';

// The features that are done or began to wait for you, and what the build went on with.
function features(before: Build, b: Build): Omit<NightLine, 'at'>[] {
  const was = (f: EngineFeature) => before.features.find((x) => x.id === f.id);
  const next = b.features.find((f) => hasStarted(b, f) && !hasStarted(before, was(f) ?? f))?.id;
  const first = next && !before.features.some((f) => hasStarted(before, f));
  const rest = b.features.flatMap((f): Omit<NightLine, 'at'>[] => {
    const why = waits(b, f);
    const did = reviewed(b, f) ? 'reviewed' : 'built';
    const over = f.doneAt && !was(f)?.doneAt;
    const now = why !== waits(before, was(f) ?? f) && why;
    return [
      ...(over ? [{ did, feature: f.id } as const] : []),
      ...(now ? [{ did: now, feature: f.id, ...(next && next !== f.id && { next }) } as const] : []),
    ];
  });
  return [...(first ? [{ did: 'started' as const, feature: next }] : []), ...rest];
}

function foundNow(before: Build, d: Draft) {
  const small = closing(d) ? ('late' as const) : ('small' as const);
  const added = d.b.features.filter((f) => f.found && !before.features.some((x) => x.id === f.id));
  return added.map((f) => ({ did: f.found?.plan ? ('plan' as const) : small, feature: f.id }));
}

// Adds what one event changed.
export function noteNight(before: Build, d: Draft) {
  const { b, at } = d;
  const { night } = b;
  if (!night) return;
  const looks = b.steps?.some((s) => s.kind === 'look') && !night.some((l) => l.did === 'looks');
  const lines = [
    ...features(before, b),
    ...(looks ? [{ did: 'looks' as const }] : []),
    ...foundNow(before, d),
    ...(isOver(b) && !isOver(before) ? [{ did: endOf(d) }] : []),
  ];
  night.push(...lines.map((l) => ({ at, ...l })));
}

export function nightOf(b: EngineBuild): BuildNightLine[] {
  const names = new Map(featuresOf(b).map((f) => [f.id, f.name || b.title]));
  const until = b.build.until ? `It was past ${hhmm(b.build.until)}` : 'It was past the stop time';
  return (b.build.night ?? []).map(({ at, did, feature, next }) => {
    const name = names.get(feature ?? '') ?? '';
    const on = next ? `. Went on with ${names.get(next)}` : '';
    const text: Record<NightLine['did'], string> = {
      started: `Started with ${name}`,
      built: `${name} is built`,
      reviewed: `${name} is built and reviewed`,
      asks: `${name} has a question for you${on}`,
      failed: `${name} could not be built${on}`,
      looks: 'Started looking for more work',
      small: `Found something small and is building it: ${name}`,
      late: `Found something small too late to build it: ${name}`,
      plan: `Found something new and wrote a plan: ${name}`,
      'stop time': `${until}, so it stopped`,
      'weekly limit': 'The weekly limit was reached, so it stopped',
      'found nothing': 'Looked twice, found nothing more and stopped',
      'nothing left': 'Nothing was left to build, so it stopped',
      stopped: 'You stopped it',
    };
    const look = did === 'looks' || did === 'found nothing';
    return { at, text: text[did], ...(feature && { feature }), ...(look && { look }) };
  });
}

const DAY = 24 * 3_600_000;
const FIVE_HOURS = 5 * 3_600_000 + 2 * 60_000;
const listed = (names: string[]) => [names.slice(0, -1).join(', '), ...names.slice(-1)].filter(Boolean).join(' and ');
const clock = (at: number, now: number) =>
  at - now < DAY ? hhmm(at) : `${new Date(at).toLocaleDateString('en-GB', { weekday: 'long' })} ${hhmm(at)}`;

// Why it ended: first what went wrong, then what was left to do.
function endedWhy(b: EngineBuild) {
  const { build } = b;
  const did = build.night?.at(-1)?.did;
  if (build.capped) return 'The weekly limit was reached.';
  if (!build.features.some((f) => madeOf(build, f).length)) return 'Nothing was finished.';
  const failed = featuresOf(b).filter((f) => stepsOf(build, f.id, 'check').at(-1)?.out?.result === 'failed');
  if (failed.length) return `The check of ${listed(failed.map((f) => f.name || b.title))} failed.`;
  if (did === 'found nothing') return 'It looked twice and found nothing more.';
  if (build.tasks.every((t) => t.step === 'done')) return 'Everything was built.';
  if (did === 'stop time') return 'Nothing new started after the stop time.';
  return 'Nothing was left that it could build.';
}

// The tasks that run, or go on or start after the stop time.
function goingOn(b: Build) {
  const next = mayAfterStop(b);
  const goes = (t: EngineTask) => underway(t) || (t.step === 'open' && (liveTry(t) || next.includes(t.n)));
  return b.tasks.filter(goes).map((t) => t.n);
}

// It is reviewed now, or what you sent back is a task a moment later.
const hasMore = (b: Build, f: EngineFeature) =>
  b.steps?.some((s) => s.feature === f.id && underway(s) && !asking(s)) ||
  b.adding?.some((a) => a.afterStop && a.feature === f.id);

// What it still builds after the stop time. A feature of which the rest is not started any more gives its tasks instead.
function goesOnWith(b: EngineBuild, closed: boolean) {
  const { build } = b;
  const going = goingOn(build);
  const busy = (n: number) => going.includes(n);
  return featuresOf(b).flatMap((f) => {
    const name = f.name || b.title;
    if (!closed) return isDone(build, f) || (waits(build, f) && !f.tasks.some(busy)) ? [] : [name];
    const own = build.tasks.filter((t) => f.tasks.includes(t.n) && busy(t.n) && !asking(t));
    if (!own.length) return hasMore(build, f) ? [name] : [];
    const rest = build.tasks.some((t) => f.tasks.includes(t.n) && t.step === 'open' && !busy(t.n));
    return rest ? own.map((t) => t.text) : [name];
  });
}

function pausedWhy(b: EngineBuild) {
  const at = featuresOf(b).find((f) => f.paused);
  return at?.name ? `Paused. You paused ${at.name}.` : 'Paused. You asked for it.';
}

// Why nothing goes on now. A build without approval waits only for a permission or the check command.
function waitsWhy({ build }: EngineBuild, { now, full }: Limits) {
  const { hold, ask, auto, restarting } = build;
  const all = everyTask(build);
  if (ask) return 'Waits for your answer.';
  if (all.some((t) => t.step === 'ready' || (t.step === 'build' && t.agent === 'on' && !asking(t)))) return undefined;
  if (restarting) return 'Waits while Mekk restarts.';
  if (hold && hold > now) {
    const limit = full || hold - now > FIVE_HOURS ? 'weekly' : '5-hour';
    return `Waits until ${clock(hold, now)}. The ${limit} limit was reached.`;
  }
  if (all.some((t) => underway(t) && !asking(t))) return undefined;
  const check = all.find((t) => t.kind === 'check' && t.step === 'blocked');
  if (check) return `Waits for you. The check failed: ${check.needs?.text}`;
  const open = all.filter((t) => asking(t) || (!auto && t.step === 'blocked'));
  if (!open.length) return undefined;
  return open.every(gaveUp) ? 'Waits for you. Nothing else can be built.' : 'Waits for your answer.';
}

// Why a build with a stop time ended or does not go on, or what it still builds after that time. Undefined while it simply
// runs until then, and in a build without a stop time.
export function whyNight(b: EngineBuild, limits: Limits): string | undefined {
  const { status, until, night } = b.build;
  if (!night || status === 'waiting') return undefined;
  const at = hhmm(b.endedAt ?? limits.now);
  if (status === 'stopped') return `You stopped it at ${at}.`;
  if (status === 'done') return `Stopped at ${at}. ${endedWhy(b)}`;
  if (status === 'paused') return pausedWhy(b);
  const why = waitsWhy(b, limits);
  if (why || (until && until > limits.now)) return why;
  const names = goesOnWith(b, Boolean(until));
  return names.length ? `Goes on until ${listed(names)} ${names.length > 1 ? 'are' : 'is'} built` : undefined;
}
