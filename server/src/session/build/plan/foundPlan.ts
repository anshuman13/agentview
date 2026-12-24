import type { Fields } from '../../../../../shared/build/fields.js';
import { planSpecPath } from '../../../../../shared/build/plan/spec.js';
import type { StepReport } from '../../../agent/types.js';
import type { EngineBuild } from '../engine/runner.js';
import type { Found, StepOut } from '../engine/types.js';
import { readPlan } from './planFiles.js';
import { writePlan } from './writePlan.js';

// What a build's search for more work hands in. A new feature or layout is only a plan, which waits for you in the build.

type Owner = Pick<EngineBuild, 'id' | 'home'>;

export function writeFound(b: Owner, chat: string, input: Fields) {
  const slug = typeof input.slug === 'string' ? input.slug : '';
  const old = readPlan(b.home, slug);
  if (old && old.found !== b.id) throw new Error(`Plan not written: "${slug}" is another plan. Use another slug.`);
  const { saved } = writePlan({ cwd: b.home, chat, input: { ...input, add_to_build: false }, found: b.id });
  return `Plan written, with the spec ${planSpecPath(saved.plan.slug)}. Now call look_done with planned.`;
}

export function takeFound(
  b: Owner,
  chat: string,
  { small, planned }: Extract<StepReport, { kind: 'look' }>,
): string | StepOut {
  if (small && planned) return 'Not taken: hand in one thing, small or planned.';
  if (small) return { found: small satisfies Found };
  if (!planned) return {};
  const saved = readPlan(b.home, planned.slug);
  if (saved?.found !== b.id || saved.chat !== chat)
    return `Not taken: this search wrote no plan "${planned.slug}". Call write_plan first.`;
  const { title, goal } = saved.plan;
  return { found: { name: title, notice: goal, why: planned.why, plan: planned.slug } };
}
