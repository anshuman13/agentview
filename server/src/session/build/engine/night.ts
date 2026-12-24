import { hhmm } from '../../../../../shared/build/build.js';
import type { BuildNightLine } from '../../../../../shared/protocol.js';
import { asking, closing, late, type Draft } from './draft.js';
import { featuresOf, hasStarted, stepsOf } from './features.js';
import type { EngineBuild } from './runner.js';
import { MAX_DRY } from './schedule.js';
import type { Build, EngineFeature, NightEnd, NightLine } from './types.js';

// What happened by the clock in a build with a stop time, by feature. The history has every step of every task.

// What a feature waits for: an answer only you can give, or work that failed.
function waits(b: Build, f: EngineFeature) {
  const mine = [
    ...b.tasks.filter((t) => f.tasks.includes(t.n)),
    ...(b.steps ?? []).filter((s) => s.feature === f.id && s.step !== 'done'),
  ];
  const blocked = mine.filter((t) => t.step === 'blocked');
  if (mine.some((t) => asking(t) || t.n === b.ask?.task) || blocked.some((t) => t.kind || t.needs?.answers?.length))
    return 'asks';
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
    return { at, text: text[did], ...(feature && { feature }) };
  });
}
