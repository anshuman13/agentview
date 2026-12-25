import path from 'node:path';
import { readJsonSync, writeJsonSync } from '../../../shared/node/json.js';
import { withoutKeys } from '../../../shared/util.js';
import { STATE_DIR } from '../config.js';
import { log } from '../log.js';
import type { AgentSession } from './session.js';

// before: the mode the chat had when it went to Plan. style: how it writes. Each only where you chose it.
type Saved = { mode?: string; before: string; style?: string };

const FILE = path.join(STATE_DIR, 'chat-modes.json');
const read = () => readJsonSync<Record<string, Saved>>(FILE, {});

function write(all: Record<string, Saved>) {
  try {
    writeJsonSync(FILE, all);
  } catch (err) {
    log('chat', 'could not save the permission mode of a chat', err);
  }
}

export function forgetModes(sessions: string[]) {
  const all = read();
  if (sessions.some((s) => s in all)) write(withoutKeys(all, sessions));
}

// The permission mode you chose for a chat and how it writes, saved by session so the chat goes on in them. Without a mode
// it goes on in Auto.
export class Mode {
  chosen: string | null = null;
  private before = 'auto';
  private style: string | undefined;
  // A fork has none until it gets its own, so it never writes its parent's.
  private session: string | null = null;

  constructor(private s: AgentSession) {}

  // The mode of the chat, and while it plans the one from before.
  get own() {
    const mode = this.s.state.session.permissionMode;
    return !mode || mode === 'plan' ? this.before : mode;
  }

  // Called before the chat goes to Plan.
  planning() {
    this.before = this.own;
  }

  choose(mode: string) {
    this.chosen = mode;
    this.save();
  }

  writes(style: string) {
    this.style = style;
    this.save();
  }

  // The agent starts its plan without a new choice, so the one from before Plan counts again.
  planDone() {
    if (this.chosen === 'plan') this.choose(this.before);
  }

  // A saved chat opens.
  load(session: string) {
    this.session = session;
    const saved = read()[session];
    if (!saved) return;
    this.style = saved.style;
    if (saved.style) this.s.setSession({ outputStyle: saved.style });
    if (!saved.mode) return;
    this.chosen = saved.mode;
    this.s.setSession({ permissionMode: saved.mode });
    // After it, as going to Plan sets it.
    this.before = saved.before;
  }

  // The chat got its session, or went on in a new one.
  bind(session: string) {
    if (session === this.session) return;
    this.session = session;
    this.save();
  }

  private save() {
    const { session, chosen, before, style } = this;
    if (session && (chosen || style))
      write({ ...read(), [session]: { ...(chosen && { mode: chosen }), before, ...(style && { style }) } });
  }
}
