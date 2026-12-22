import type { AgentEvent } from '../../../../shared/protocol.js';
import { helperEnded } from '../../../../shared/build/build.js';
import { plural } from '../../../../shared/util.js';
import type { AgentSession } from '../session.js';

// Claude starts a turn by itself when a helper ends. When none has started after this long, the server sends one.
const WAKE_MS = 5000;

// The helpers of a build's task: the task stays open while they run, one that ends wakes the chat, and Pause or Stop stops them.
export class BuildHelpers {
  // The turn has ended and the task has not, because helpers still run.
  waiting = false;
  private ended = new Map<string, string>();
  private timer: NodeJS.Timeout | null = null;
  // Since a pause or stop and until your next message, a turn that a background task starts is stopped.
  private quiet = false;
  private stopNext = false;

  constructor(
    private s: AgentSession,
    private wake: (text: string) => void,
  ) {}

  private live() {
    return this.s.state.events.filter((e): e is AgentEvent => e.kind === 'agent' && e.status === 'running');
  }

  // A helper's own helpers report to it, not to the chat.
  running() {
    return this.live().filter((a) => !a.parent).length;
  }

  // True when the task stays open for helpers.
  hold() {
    const n = this.running();
    if (!n) return false;
    this.waiting = true;
    this.s.setStatus(`Waiting for ${plural(n, 'helper')}`);
    return true;
  }

  // A turn has ended, so nothing is left to wake for until the task is held again.
  reset() {
    this.waiting = false;
    this.ended.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  noteEnd(a: AgentEvent) {
    if (!this.waiting || a.parent || a.status === 'running') return;
    this.ended.set(a.toolUseId, a.description);
    this.timer ??= setTimeout(() => {
      const names = [...this.ended.values()];
      const waiting = this.waiting && !this.s.state.session.running;
      this.timer = null;
      this.ended.clear();
      if (waiting) this.wake(helperEnded(names, this.running()));
    }, WAKE_MS);
  }

  stop() {
    for (const a of this.live()) void this.s.stopTask(a.toolUseId);
  }

  pause() {
    this.reset();
    this.quiet = true;
    this.stop();
  }

  // Your message or a resumed build: the chat may be woken again.
  allowTurns() {
    this.quiet = this.stopNext = false;
  }

  woken() {
    this.stopNext = this.quiet;
  }

  // The CLI ignores an interrupt before the turn has output, so a woken turn is stopped at its first.
  output() {
    if (!this.stopNext) return;
    this.stopNext = false;
    void this.s.interrupt();
  }
}
