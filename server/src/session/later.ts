import path from 'node:path';
import { readJsonSync, writeJsonSync } from '../../../shared/node/json.js';
import type { PendingRequest } from '../../../shared/protocol.js';
import { STATE_DIR } from '../config.js';
import { log } from '../log.js';

// The requests you put off, on disk. A restart ends the agent that waits, and its chat asks the same again in the same
// session, so a request is known by its session and by what it asks.
type PutOff = { session: string; asks: string; until: number };

const wellFormed = (p: unknown): p is PutOff => {
  const { session, asks, until } = (p ?? {}) as Partial<PutOff>;
  return typeof session === 'string' && typeof asks === 'string' && typeof until === 'number';
};

export const asksOf = (r: PendingRequest) =>
  JSON.stringify(r.kind === 'question' ? r.questions : [r.toolName, r.input]);

export class LaterStore {
  private known: PutOff[] | undefined;

  constructor(private file: string) {}

  private get all() {
    if (!this.known) {
      const saved = readJsonSync<unknown>(this.file, []);
      this.known = Array.isArray(saved) ? saved.filter(wellFormed) : [];
    }
    return this.known;
  }

  private save(all: PutOff[]) {
    this.known = all;
    try {
      writeJsonSync(this.file, all);
    } catch (err) {
      log('chat', 'could not save the requests you put off', err);
    }
  }

  // The time that is still to come for this request.
  until(session: string, asks: string, now = Date.now()) {
    return this.all.find((p) => p.session === session && p.asks === asks && p.until > now)?.until;
  }

  forget(sessions: string[]) {
    const rest = this.all.filter((p) => !sessions.includes(p.session));
    if (rest.length !== this.all.length) this.save(rest);
  }

  // One whose time has passed only counts while its agent still waits, which keeps the time itself.
  set(session: string, asks: string, until: number | undefined, now = Date.now()) {
    const rest = this.all.filter((p) => p.until > now && !(p.session === session && p.asks === asks));
    if (until || rest.length !== this.all.length) this.save(until ? [...rest, { session, asks, until }] : rest);
  }
}

export const laterStore = new LaterStore(path.join(STATE_DIR, 'later.json'));
