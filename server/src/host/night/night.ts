import path from 'node:path';
import { readJsonSync, writeJsonSync } from '../../../../shared/node/json.js';
import type { ChatRun } from '../../../../shared/protocol.js';
import { STATE_DIR } from '../../config.js';
import { log } from '../../log.js';
import { Awake } from './awake.js';

// A build with a stop time runs for the night: nothing about it rings before then, and its Mac stays awake until it ends.

const EVERY_MS = 30_000;

// Its stop time is still to come, also when it has ended already.
export const isQuiet = (run: Pick<ChatRun, 'kind' | 'until'> | undefined, now = Date.now()) =>
  run?.kind === 'build' && Boolean(run.until && run.until > now);

export const isOvernight = (run: ChatRun) => run.kind === 'build' && Boolean(run.until) && run.state !== 'done';

// The build in the chat itself whose turns stay quiet now, also those that land its branch after it has ended. One on the
// engine has sessions of its own.
export const quietTurns = (runs: ChatRun[], chatId: string, now = Date.now()) =>
  runs.find((r) => r.chatId === chatId && !r.engine && isQuiet(r, now));

type Held = { run: string; failed?: true };
type Tell = (run: ChatRun, failed: boolean) => void;

// Keeps which builds had something to say, not what: at the stop time you are told how things stand then, so an answered
// question does not ring any more. It is on disk, because the host can restart during the night.
export class Night {
  private known: Held[] | undefined;
  private runs: () => ChatRun[] = () => [];
  private tell: Tell | undefined;

  constructor(
    private file: string,
    private awake = new Awake(),
  ) {}

  private get held() {
    if (!this.known) {
      const saved = readJsonSync<unknown>(this.file, []);
      this.known = Array.isArray(saved) ? saved.filter((h): h is Held => typeof h?.run === 'string') : [];
    }
    return this.known;
  }

  private save(held: Held[]) {
    this.known = held;
    try {
      writeJsonSync(this.file, held);
    } catch (err) {
      log('night', 'could not save what waits for the stop time', err);
    }
  }

  start(runs: () => ChatRun[], tell: Tell) {
    this.runs = runs;
    this.tell = tell;
    setInterval(() => this.check(), EVERY_MS).unref();
    this.check();
  }

  // True when it may not ring now, and then it is told at the stop time.
  hold(run: ChatRun | undefined, failed = false) {
    if (!run || !isQuiet(run)) return false;
    const old = this.held.find((h) => h.run === run.id);
    if (!old || (failed && !old.failed))
      this.save([...this.held.filter((h) => h !== old), { run: run.id, ...(failed && { failed: true }) }]);
    return true;
  }

  forget(runs: string[]) {
    if (this.held.some((h) => runs.includes(h.run))) this.save(this.held.filter((h) => !runs.includes(h.run)));
  }

  // Also after each change of a run, so a stop time you take away or move is followed at once.
  check() {
    const { tell } = this;
    if (!tell) return;
    const runs = this.runs();
    this.awake.keep(runs.some(isOvernight));
    const of = (h: Held) => runs.find((r) => r.id === h.run);
    const due = this.held.filter((h) => !isQuiet(of(h)));
    if (!due.length) return;
    // Saved first, so nothing is told twice.
    this.save(this.held.filter((h) => !due.includes(h)));
    for (const h of due) {
      const run = of(h);
      if (run) tell(run, Boolean(h.failed));
    }
  }
}

export const night = new Night(path.join(STATE_DIR, 'held-notifications.json'));
