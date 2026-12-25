import { randomUUID } from 'node:crypto';
import { endsByItself } from '../../../../../shared/build/build.js';
import { specWaits } from '../../../../../shared/build/comments.js';
import { CHOOSE_PATH, LOOK_AT_BUILT, type DesignPath } from '../../../../../shared/build/design.js';
import type { ChatRun, DesignAct } from '../../../../../shared/protocol.js';
import { errText } from '../../../../../shared/util.js';
import type { AgentSession } from '../../session.js';
import type { CompareStep } from './compare.js';
import type { DesignStep } from './design.js';
import { ROUND_INSTRUCTION } from '../runs.js';

type Loop = {
  run: () => ChatRun | undefined;
  goOn: (run: ChatRun) => void;
  take: (run: ChatRun, picked: DesignPath) => void;
  answered: (run: ChatRun) => void;
  // Every built screen has your answer.
  compared: (run: ChatRun) => void;
  resume: () => void;
};

// What you do in the design step and in Compare, from the chat, the apps or the chat that started the build.
export class DesignActs {
  constructor(
    private s: AgentSession,
    private design: DesignStep,
    private compare: CompareStep,
    private loop: Loop,
  ) {}

  private get run() {
    return this.loop.run();
  }

  // What the agent gets for a message of yours: in the design step a brief about the version on show, else null.
  message(text: string) {
    const run = this.run;
    if (run?.phase !== 'design') return null;
    this.loop.answered(run);
    return `${this.design.message(run, text)}\n\n${ROUND_INSTRUCTION}`;
  }

  // The design step sends its own briefs: a message during a turn waits for its version, and a turn cut off by a restart
  // is sent again by kick.
  get isOpen() {
    return this.run?.phase === 'design';
  }

  // What a client asks of the design. An answer it can show is thrown.
  act(act: DesignAct) {
    const run = this.run;
    if (!run?.design) throw new Error('This chat has no build with a design');
    if (act.op === 'show') return this.design.show(run, act);
    if (act.op === 'notes') return this.design.note(run, act);
    if (act.op === 'approve') return this.approveOne(run, act);
    if (this.s.state.session.running || run.state !== 'paused')
      throw new Error('Wait for this turn to end, or stop it');
    if (act.op === 'path') {
      if (run.phase !== 'spec' && run.phase !== 'design') throw new Error('The build has started');
      if (specWaits(run)) throw new Error('Send or remove your comments on the spec first');
      return this.loop.take(run, act.path);
    }
    if (act.op === 'accept' || act.op === 'back') return this.look(run, act);
    if (run.phase !== 'design') throw new Error('The design step is over');
    return this.sendNotes(run, act);
  }

  // Also while a turn or a compact runs.
  private approveOne(run: ChatRun, at: { screen: string; version: number }) {
    if (run.phase !== 'design') throw new Error('The design step is over');
    this.design.approve(run, at, this.turns(run));
    this.approved(run);
  }

  // A turn of the build runs, which may draw.
  private turns(run: ChatRun) {
    return Boolean(this.s.state.session.running) && run.state === 'running';
  }

  private look(run: ChatRun, act: Extract<DesignAct, { op: 'accept' | 'back' }>) {
    if (run.why !== LOOK_AT_BUILT) throw new Error('No built screen waits for you');
    if (act.op === 'accept') this.compare.accept(run, act.screen);
    else this.compare.sendBack(run, act.screen, act.text);
    if (!this.compare.waits(run)) this.loop.compared(run);
  }

  // The spec starts once every screen is approved. A run that waits for a time of its own does it then, and one whose
  // turn runs does it after that turn.
  private approved(run: ChatRun) {
    if (this.design.isDone(run) && run.state === 'paused' && !endsByItself(run.why)) this.loop.goOn(run);
  }

  private sendNotes(run: ChatRun, act: Extract<DesignAct, { op: 'send' }>) {
    if (this.s.state.session.readOnly) throw new Error('This chat is read-only');
    this.design.show(run, act);
    if (act.notes) this.design.note(run, { ...act, notes: act.notes });
    const typed = act.text.trim();
    const notes = this.design.notesOn(run, act).map((n, i) => `${i + 1}. ${n.text}`);
    const text = [typed, ...notes].filter(Boolean).join('\n') || 'Iterate';
    const id = randomUUID();
    const brief = this.message(typed);
    if (!brief) return;
    this.s.pushEvent({ id, kind: 'user', text, at: Date.now() });
    this.s.enqueue(brief, id, true);
  }

  // "Approve Memory", typed in the design step.
  typedApproval(text: string, id: string = randomUUID()) {
    const run = this.run;
    if (run?.phase !== 'design') return false;
    const version = this.design.named(run, text);
    if (!version) return false;
    this.s.pushEvent({ id, kind: 'user', text, at: Date.now() });
    try {
      this.approveOne(run, version);
    } catch (err) {
      this.s.system(errText(err), true);
    }
    return true;
  }

  // The approve tool of the chat that started the build: goes on with whatever waits. Returns what stays open.
  approve() {
    const run = this.run;
    const waits = run && specWaits(run);
    if (waits) return waits;
    if (run?.why === CHOOSE_PATH && !run.design?.path) return 'you choose in its chat whether it starts with a design';
    if (run?.why === LOOK_AT_BUILT && !this.s.state.session.running) {
      this.compare.acceptAll(run);
      this.loop.compared(run);
      return null;
    }
    if (run?.phase !== 'design') {
      this.loop.resume();
      return null;
    }
    const left = this.design.approveAll(run, this.turns(run));
    this.approved(run);
    return left.length ? `no finished version yet of ${left.join(', ')}` : null;
  }
}
