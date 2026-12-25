import type { Fields } from '../../../../../shared/build/fields.js';
import { planSpecPath } from '../../../../../shared/build/plan/spec.js';
import type { StepReport } from '../../../agent/types.js';
import type { EngineBuild } from '../engine/runner.js';
import type { Found, StepOut } from '../engine/types.js';
import { readState, writeState } from '../design/designFiles.js';
import { closeSpec, joinPlan, sameScreen } from './joinPlan.js';
import { readPlan, writePlanFile } from './planFiles.js';
import { writePlan } from './writePlan.js';

// What a build's search for more work hands in. A new feature or layout is a plan, whose parts the
// build makes too. Found after the stop time it waits for you in the build.

type Owner = Pick<EngineBuild, 'id' | 'home'>;

export function writeFound(b: Owner, chat: string, input: Fields) {
  const slug = typeof input.slug === 'string' ? input.slug : '';
  const old = readPlan(b.home, slug);
  if (old && (old.found !== b.id || old.joined))
    throw new Error(`Plan not written: "${slug}" is another plan. Use another slug.`);
  const { saved } = writePlan({ cwd: b.home, chat, input: { ...input, add_to_build: false }, found: b.id });
  return `Plan written, with the spec ${planSpecPath(saved.plan.slug)}. Now call look_done with planned.`;
}

export function takeFound(
  b: EngineBuild,
  chat: string,
  { small, planned, tried }: Extract<StepReport, { kind: 'look' }>,
): string | StepOut {
  if (small && planned) return 'Not taken: hand in one thing, small or planned.';
  const where = tried ? { tried } : {};
  if (small) return { ...where, found: small satisfies Found };
  if (!planned) return where;
  const saved = readPlan(b.home, planned.slug);
  if (saved?.found !== b.id || saved.chat !== chat)
    return `Not taken: this search wrote no plan "${planned.slug}". Call write_plan first.`;
  if (saved.joined) return `Not taken: the build has the plan "${planned.slug}" already.`;
  const same = sameScreen(b, saved.plan);
  if (same)
    return `Not taken: the build already changes the screen ${same}. Give it another id and name with write_plan, then call look_done again.`;
  const { title, goal } = saved.plan;
  return { ...where, found: { name: title, notice: goal, why: planned.why, plan: planned.slug } };
}

// Its parts as features of the build, with its drawings as the ones the built screens are compared with.
export function joinFound(b: EngineBuild, slug: string, from: number) {
  const saved = readPlan(b.home, slug);
  const state = readState(b.home, slug);
  if (!saved || !state) throw new Error('The plan or its drawings cannot be read');
  state.approved = Object.fromEntries(Object.entries(saved.drawn).map(([id, d]) => [id, d.version]));
  writeState(b.home, slug, state);
  const joining = joinPlan(b, saved, from);
  writePlanFile(b.home, { ...saved, joined: true });
  closeSpec(b.home, slug);
  return joining;
}
