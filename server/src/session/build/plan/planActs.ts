import { APP_VIEW, noteLine, versionPath, type DesignNote } from '../../../../../shared/build/design.js';
import { untilAt } from '../../../../../shared/build/build.js';
import type { Fields } from '../../../../../shared/build/fields.js';
import { buildOrder, planScreens } from '../../../../../shared/build/plan/plan.js';
import { planSpecPath } from '../../../../../shared/build/plan/spec.js';
import type { PlanAct } from '../../../../../shared/protocol.js';
import { promptOnDisk } from '../../../workspace/mekk.js';
import { readState, writeState } from '../design/designFiles.js';
import type { AgentSession } from '../../session.js';
import { beforeNight, refusesCheck, settle, settledTasks } from './before.js';
import {
  isApproved,
  isReady,
  newCheck,
  plansOf,
  readPlan,
  readyLine,
  revOf,
  unsentNotes,
  waitsFor,
  writePlanFile,
  type SavedPlan,
} from './planFiles.js';
import { writePlan } from './writePlan.js';

const END_TURN = 'Tell the user in one sentence what it builds, and end your turn.';

type Act<Op extends PlanAct['op']> = Extract<PlanAct, { op: Op }>;

// The plans of a chat: its agent writes them, and you choose, ask for changes and approve in the apps. What you ask
// goes to the chat as a message of yours, so the agent changes the plan with everything it knows.
export class PlanActs {
  // How the build of the next plan runs, from the /build line that asked for it.
  next: NonNullable<SavedPlan['how']> | undefined;

  // The newest plan waits for Build all, so the chat needs you.
  ready = false;
  // The plan this turn wrote.
  private wrote: string | undefined;

  constructor(private s: AgentSession) {}

  private get chat() {
    return this.s.firstSession ?? this.s.state.session.sessionId ?? '';
  }

  async write(input: Fields) {
    const { saved, reply } = writePlan({ cwd: this.s.cwd, chat: this.chat, input, how: this.next });
    this.next = undefined;
    this.wrote = saved.plan.slug;
    this.show(saved);
    // A note you did not send waits for you.
    if (!saved.how?.auto || unsentNotes(this.s.cwd, saved)) return promptOnDisk(this.s.cwd, reply);
    if (newCheck(this.s.cwd, saved.plan)) this.s.system(`The build runs a new check command: ${saved.plan.check}`);
    // You asked for no approval, so the plan is approved as it was written.
    await this.approve(saved, revOf(saved));
    return `Plan written, and its build has started by itself. ${END_TURN}`;
  }

  // Only the last plan of a turn is told, once the agent has nothing more to change.
  turnEnded() {
    const saved = this.wrote ? readPlan(this.s.cwd, this.wrote) : null;
    this.wrote = undefined;
    if (!saved || saved.started) return;
    saved.said = Date.now();
    writePlanFile(this.s.cwd, saved);
    for (const line of readyLine(saved)) this.s.pushEvent(line);
    this.show(saved);
  }

  // A chat that opens has its plan and the lines of its plans again, which are in no transcript.
  load() {
    const { sessionId } = this.s.state.session;
    if (!sessionId) return;
    const plans = plansOf(this.s.cwd, [this.s.firstSession, sessionId]);
    this.s.log.weave(plans.flatMap(readyLine));
    if (plans[0]) this.show(plans[0]);
  }

  // Clients read the plan again.
  private show(saved: SavedPlan) {
    const { plan, at } = saved;
    this.ready = isReady(saved);
    this.s.setSession({ plan: { slug: plan.slug, at } });
  }

  private save(saved: SavedPlan) {
    saved.at = Math.max(Date.now(), saved.at + 1);
    writePlanFile(this.s.cwd, saved);
    this.show(saved);
  }

  private find(slug: string) {
    const saved = readPlan(this.s.cwd, slug);
    if (!saved || ![this.chat, this.s.state.session.sessionId].includes(saved.chat))
      throw new Error('This chat has no such plan');
    if (saved.started) throw new Error('Its build has started. Tell the chat what to change');
    return saved;
  }

  async act(slug: string, act: PlanAct) {
    if (this.s.state.session.readOnly) throw new Error('This chat is read-only');
    const saved = this.find(slug);
    if (act.op === 'choose') return this.choose(saved, act);
    if (act.op === 'change') return this.change(saved, act);
    if (act.op === 'notes') return this.note(saved, act);
    if (act.op === 'settle') {
      settle(saved, newCheck(this.s.cwd, saved.plan), act.question, act.answer);
      return this.save(saved);
    }
    return this.approve(saved, act.rev, act.night);
  }

  private async choose(saved: SavedPlan, act: Act<'choose'>) {
    const choice = saved.plan.choices.find((c) => c.id === act.choice);
    if (!choice?.options.includes(act.option)) throw new Error('This plan has no such option');
    const now = saved.picked[choice.id] ?? choice.pick;
    // The same pick again asks once more when the agent did not follow it.
    if (now === act.option && (!saved.picked[choice.id] || this.s.state.session.running)) return;
    saved.picked[choice.id] = act.option;
    delete saved.approved;
    this.save(saved);
    await this.s.queueNext(
      `For "${choice.question}" I pick "${act.option}" instead of "${now === act.option ? choice.pick : now}". Change the plan "${saved.plan.slug}" and the drawings that show it, with write_plan.`,
    );
  }

  private async change(saved: SavedPlan, act: Act<'change'>) {
    const { plan } = saved;
    const part = plan.parts.find((p) => (act.screen ? p.screens.some((s) => s.id === act.screen) : p.id === act.part));
    const screen = planScreens(plan).find((s) => s.id === act.screen);
    if ((act.screen && !screen) || (act.part && !part)) throw new Error('This plan has no such part');
    const version = screen && saved.drawn[screen.id]?.version;
    const notes = screen && version ? (act.notes ?? this.takeNotes(saved, screen.id, version)) : [];
    const text = act.text.trim();
    if (!text && !notes.length) throw new Error('Say what should change');
    saved.asked = true;
    delete saved.approved;
    this.save(saved);
    const about = [
      `About the plan "${plan.slug}"`,
      part ? `, part "${part.name}"` : '',
      screen && version
        ? `, the drawing ${versionPath(plan.slug, screen.id, version)} (${screen.name}, ${APP_VIEW[screen.app]})`
        : '',
    ].join('');
    await this.s.queueNext([`${about}:`, text, ...notes.map(noteLine)].filter(Boolean).join('\n'));
  }

  // The unsent notes of a version, which go with your message.
  private takeNotes({ plan }: SavedPlan, screen: string, version: number): DesignNote[] {
    const state = readState(this.s.cwd, plan.slug);
    const mine = state?.notes.filter((n) => n.screen === screen && n.version === version) ?? [];
    if (!state || !mine.length) return [];
    state.notes = state.notes.filter((n) => !mine.includes(n));
    writeState(this.s.cwd, plan.slug, state);
    return mine.flatMap((n) => n.notes);
  }

  private note(saved: SavedPlan, { screen, version, notes }: Act<'notes'>) {
    const { slug } = saved.plan;
    const state = readState(this.s.cwd, slug);
    if (!state?.versions.some((v) => v.screen === screen && v.version === version))
      throw new Error('This plan has no such drawing');
    state.notes = state.notes.filter((n) => n.screen !== screen || n.version !== version);
    if (notes.length) state.notes.push({ screen, version, notes });
    writeState(this.s.cwd, slug, state);
    this.save(saved);
  }

  // Build all: the plan as you saw it, with its drawings, decisions, spec and check command.
  // night: Build overnight, which says itself what happens when all is built.
  private async approve(saved: SavedPlan, rev: string, night?: Act<'approve'>['night']) {
    if (rev !== revOf(saved)) throw new Error('The plan has changed. Look at it again before Build all');
    if (saved.asked && this.s.state.session.running)
      throw new Error('The change you asked for is being made. Wait for this turn to end, or stop it');
    const unsent = unsentNotes(this.s.cwd, saved);
    if (unsent) throw new Error(unsent);
    const waits = waitsFor(this.s.cwd, saved);
    if (waits) throw new Error(`${waits}. Ask the chat to write the plan again`);
    const [open] = night ? beforeNight(saved, newCheck(this.s.cwd, saved.plan)) : [];
    if (open) throw new Error(`Answer this before the night: ${open.needs.text}`);
    const state = readState(this.s.cwd, saved.plan.slug);
    if (!state) throw new Error('The drawings of this plan cannot be read');
    state.approved = Object.fromEntries(Object.entries(saved.drawn).map(([id, d]) => [id, d.version]));
    writeState(this.s.cwd, saved.plan.slug, state);
    saved.approved = { rev, at: Date.now() };
    this.save(saved);
    const how = { ...saved.how, ...(night && { until: untilAt(night.until), more: night.more }) };
    await this.s.startPlan?.(saved.plan.slug, how);
    const now = readPlan(this.s.cwd, saved.plan.slug);
    if (now) this.save(now);
  }
}

// Hands an approved plan to the build once: its spec, the check command you approved and its parts as
// features, with their tasks' places in the spec. The plan no longer changes after it.
export function takeApproved(cwd: string, slug: string) {
  const saved = readPlan(cwd, slug);
  if (!saved || saved.started || !isApproved(cwd, saved)) throw new Error('This plan is not approved as it is now');
  writePlanFile(cwd, { ...saved, started: Date.now() });
  const order = buildOrder(saved.plan);
  const place = (id: string) => order.findIndex((t) => t.id === id) + 1;
  return {
    saved,
    title: saved.plan.title,
    // For a build that could not start.
    giveBack: () => writePlanFile(cwd, saved),
    spec: planSpecPath(slug),
    check: saved.plan.check,
    refusedCheck: refusesCheck(saved),
    settled: settledTasks(saved),
    features: saved.plan.parts.map((p) => ({
      id: p.id,
      name: p.name,
      text: p.notice,
      tasks: p.tasks.map((t) => place(t.id)),
    })),
  };
}
