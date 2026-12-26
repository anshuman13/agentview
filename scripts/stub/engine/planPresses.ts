// What you do with a plan on the stub, with the refusals of server/src/session/build/plan/planActs.ts. The agent's part, the
// changed plan and drawing, comes after one step of /stub/pace.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readState, writeState } from '../../../server/src/session/build/design/designFiles';
import { untilAt } from '../../../shared/build/build';
import { settle } from '../../../server/src/session/build/plan/before';
import {
  newCheck,
  readPlan,
  revOf,
  unsentNotes,
  waitsFor,
  writePlanFile,
  type SavedPlan,
} from '../../../server/src/session/build/plan/planFiles';
import { writePlan } from '../../../server/src/session/build/plan/writePlan';
import { noteLine, versionPath, type DesignNote } from '../../../shared/build/design';
import { planScreens, type PlanPart } from '../../../shared/build/plan/plan';
import { CUT } from '../../../shared/build/plan/testPlan';
import type { PlanAct } from '../../../shared/protocol';
import { errText } from '../../../shared/util';
import { paceMs } from '../prompt';
import { page } from './pages';

type Chat = { id: string; cwd: string; sessionId: string };
type Act<Op extends PlanAct['op']> = Extract<PlanAct, { op: Op }>;
type Change = { screen?: string; part?: string; text?: string };
type Wire = {
  // The windows read the plan again.
  read: (chat: Chat, at: number) => void;
  say: (chat: Chat, kind: 'user' | 'assistant', text: string) => void;
  build: (chat: Chat, title: string, night?: { until: number; more?: string }) => void;
};

export function write(cwd: string, rel: string, text: string) {
  mkdirSync(path.dirname(path.join(cwd, rel)), { recursive: true });
  writeFileSync(path.join(cwd, rel), text);
}

export class PlanPresses {
  private timer: Timer | undefined;

  constructor(private wire: Wire) {}

  act(chat: Chat, slug: string, a: PlanAct) {
    const saved = readPlan(chat.cwd, slug);
    if (!saved) throw new Error('This chat has no such plan');
    if (saved.started) throw new Error('Its build has started. Tell the chat what to change');
    if (a.op === 'approve') this.approve(chat, saved, a);
    else if (a.op === 'notes') this.note(chat, saved, a);
    else if (a.op === 'choose') this.choose(chat, saved, a);
    else if (a.op === 'settle') {
      settle(saved, newCheck(chat.cwd, saved.plan), a.question, a.answer);
      this.save(chat, saved);
    } else this.change(chat, saved, a);
  }

  private save(chat: Chat, saved: SavedPlan) {
    saved.at = Math.max(Date.now(), saved.at + 1);
    writePlanFile(chat.cwd, saved);
    this.wire.read(chat, saved.at);
  }

  private approve(chat: Chat, saved: SavedPlan, { rev, night }: Act<'approve'>) {
    if (rev !== revOf(saved)) throw new Error('The plan has changed. Look at it again before Build all');
    if (saved.asked) throw new Error('The change you asked for is being made. Wait for this turn to end, or stop it');
    const unsent = unsentNotes(chat.cwd, saved);
    if (unsent) throw new Error(unsent);
    const waits = waitsFor(chat.cwd, saved);
    if (waits) throw new Error(`${waits}. Ask the chat to write the plan again`);
    this.wire.build(chat, saved.plan.title, night && { until: untilAt(night.until), more: night.more });
    this.wire.read(chat, Date.now());
  }

  private note(chat: Chat, saved: SavedPlan, { screen, version, notes }: Act<'notes'>) {
    const state = readState(chat.cwd, saved.plan.slug);
    if (!state?.versions.some((v) => v.screen === screen && v.version === version))
      throw new Error('This plan has no such drawing');
    state.notes = state.notes.filter((n) => n.screen !== screen || n.version !== version);
    if (notes.length) state.notes.push({ screen, version, notes });
    writeState(chat.cwd, saved.plan.slug, state);
    this.save(chat, saved);
  }

  private choose(chat: Chat, saved: SavedPlan, a: Act<'choose'>) {
    const choice = saved.plan.choices.find((c) => c.id === a.choice);
    if (!choice?.options.includes(a.option)) throw new Error('This plan has no such option');
    const now = saved.picked[choice.id] ?? choice.pick;
    if (now === a.option) return;
    saved.picked[choice.id] = a.option;
    this.save(chat, saved);
    this.wire.say(chat, 'user', `For "${choice.question}" I pick "${a.option}" instead of "${now}".`);
    this.later(chat, saved.plan.slug);
  }

  private change(chat: Chat, saved: SavedPlan, a: Act<'change'>) {
    const { parts } = saved.plan;
    const part = parts.find((p) => (a.screen ? p.screens.some((s) => s.id === a.screen) : p.id === a.part));
    const screen = planScreens(saved.plan).find((s) => s.id === a.screen);
    if ((a.screen && !screen) || (a.part && !part)) throw new Error('This plan has no such part');
    const notes = a.notes ?? (screen ? this.takeNotes(chat, saved, screen.id) : []);
    const text = a.text.trim();
    if (!text && !notes.length) throw new Error('Say what should change');
    saved.asked = true;
    this.save(chat, saved);
    const about = part ? `About the part "${part.name}"${screen ? `, the drawing of ${screen.name}` : ''}:` : '';
    this.wire.say(chat, 'user', [about, text, ...notes.map(noteLine)].filter(Boolean).join('\n'));
    this.later(chat, saved.plan.slug, { screen: screen?.id, part: part?.id, text: text || notes[0].text });
  }

  // The unsent notes of a drawing, which go with your message.
  private takeNotes({ cwd }: Chat, { plan, drawn }: SavedPlan, screen: string): DesignNote[] {
    const state = readState(cwd, plan.slug);
    const mine = state?.notes.filter((n) => n.screen === screen && n.version === drawn[screen].version) ?? [];
    if (!state || !mine.length) return [];
    writeState(cwd, plan.slug, { ...state, notes: state.notes.filter((n) => !mine.includes(n)) });
    return mine.flatMap((n) => n.notes);
  }

  private later(chat: Chat, slug: string, change: Change = {}) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      try {
        this.rewrite(chat, slug, change);
      } catch (err) {
        console.error(`stub engine: ${errText(err)}`);
      }
    }, paceMs());
  }

  // The agent's turn: your picks are in the plan and its drawings, a drawing you wrote about gets a new version, and a part
  // a new task.
  private rewrite(chat: Chat, slug: string, { screen, part, text = '' }: Change) {
    const saved = readPlan(chat.cwd, slug);
    if (!saved || saved.started) return;
    const { plan, picked, drawn } = saved;
    const choices = plan.choices.map((c) => ({ ...c, pick: picked[c.id] ?? c.pick }));
    const picks = Object.fromEntries(choices.map((c) => [c.id, c.pick]));
    const draw = (id: string, version: number, summary?: string) =>
      write(chat.cwd, versionPath(slug, id, version), page(id, 'drawn', { picks, summary }));
    const shows = plan.choices.filter((c) => picked[c.id]).flatMap((c) => c.shows);
    for (const id of shows) draw(id, drawn[id].version);
    if (screen) draw(screen, drawn[screen].version + 1, `Changed: ${text}`);
    const parts = plan.parts.map((p) => (!screen && p.id === part ? withTask(p, text) : p));
    const { saved: next } = writePlan({
      cwd: chat.cwd,
      chat: chat.sessionId,
      input: { slug, choices, parts, cut: CUT },
    });
    this.wire.read(chat, next.at);
    const drew = screen || shows.length;
    this.wire.say(chat, 'assistant', drew ? 'I changed the plan and its drawing.' : 'I changed the plan.');
  }
}

function withTask(p: PlanPart, text: string): PlanPart {
  const name = text
    .replace(/[()\s]+/g, ' ')
    .trim()
    .slice(0, 60);
  const n = p.tasks.length + 1;
  const task = { id: `${p.id}-${n}`, name, files: [`src/${p.id}/change${n}.ts`], what: name, done: name };
  return { ...p, tasks: [...p.tasks, { ...task, screens: [], after: [], refs: [] }] };
}
