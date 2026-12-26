import os from 'node:os';
import path from 'node:path';
import type { ToldAt } from '../../../shared/protocol.js';
import { jsonFile, readJsonSync } from '../../../shared/node/json.js';
import { hubRows } from '../integrations/assistant.js';
import { preferenceLine } from '../../../shared/workspace/preferences.js';
import { preferences, type Memory } from './tools/wiki.js';

// The memories each chat was told and since when, by its session or thread id. Chats told the same share one set.
type Kept = { sets: Record<string, string[]>; chats: Record<string, [at: number, set: string][]> };

const FILE = path.join(os.homedir(), '.mekk', 'told.json');
const store = jsonFile<Kept>(FILE, { sets: {}, chats: {} });
const KEEP_MS = 90 * 24 * 3_600_000;
const HUB_WAIT = 1500;

const setKey = (ids: string[]) => Bun.hash(ids.join('\n')).toString(36);

function toldOf(id: string | undefined): ToldAt[] {
  if (!id) return [];
  const { sets, chats } = readJsonSync<Kept>(FILE, { sets: {}, chats: {} });
  return (chats[id] ?? []).map(([at, set]) => ({ at, ids: sets[set] ?? [] }));
}

const saveTold = (id: string, log: ToldAt[]) =>
  store.update((kept) => {
    const old = Date.now() - KEEP_MS;
    const chats = Object.fromEntries(Object.entries(kept.chats).filter(([, l]) => (l.at(-1)?.[0] ?? 0) > old));
    chats[id] = log.map((t) => [t.at, setKey(t.ids)]);
    const used = new Set(Object.values(chats).flatMap((l) => l.map(([, set]) => set)));
    const all = { ...kept.sets, ...Object.fromEntries(log.map((t) => [setKey(t.ids), t.ids])) };
    return { sets: Object.fromEntries(Object.entries(all).filter(([k]) => used.has(k))), chats };
  });

// What changed for a chat that was told `before`: a memory that is new or has other words, and one that is not in
// `live` any more. One that only gave way to others in the limit still holds.
export function toldNews(before: Memory[], given: Memory[], live: Memory[]): string {
  const had = new Map(before.map((m) => [m.id, m.text]));
  const holds = new Map(live.map((m) => [m.id, m.text]));
  const lines = (list: Memory[]) => list.map((m) => preferenceLine(m.text));
  const now = lines(given.filter((m) => had.get(m.id) !== m.text));
  const gone = lines(before.filter((m) => holds.get(m.id) !== m.text));
  return [
    ...(gone.length ? ["These of the user's preferences no longer hold:", ...gone] : []),
    ...(now.length ? ['The user approved these preferences, which hold from now on:', ...now] : []),
  ].join('\n');
}

// What one chat is told to remember: all of it when its agent starts, and with a later message what changed since.
export class Told {
  private given: Memory[] | null = null;
  private saved = '';
  log: ToldAt[];

  constructor(
    private cwd: () => string,
    resume: string | undefined,
    private changed: (log: ToldAt[]) => void,
  ) {
    this.log = toldOf(resume);
  }

  start(): string {
    // For the first message, and the next chat.
    void hubRows('facts').catch(() => undefined);
    const { text, given } = preferences(this.cwd());
    this.note(given);
    return text;
  }

  // A build's agent is told no memories.
  none() {
    this.given = null;
    return '';
  }

  async news(): Promise<string> {
    const before = this.given;
    if (!before) return '';
    const pulled = await Promise.race([
      hubRows('facts').then(
        () => true,
        () => false,
      ),
      Bun.sleep(HUB_WAIT).then(() => false),
    ]);
    // Without the hub's answer the copy may be empty, which says nothing about the memories.
    if (!pulled || this.given !== before) return '';
    const { given, live } = preferences(this.cwd());
    this.note(given);
    return toldNews(before, given, live);
  }

  private note(given: Memory[]) {
    this.given = given;
    const ids = given.map((m) => m.id);
    const last = this.log.at(-1)?.ids ?? [];
    if (ids.length === last.length && ids.every((id) => last.includes(id))) return;
    this.log = [...this.log, { at: Date.now(), ids }];
    this.changed(this.log);
  }

  save(id: string | null | undefined) {
    const now = `${id}:${this.log.length}`;
    if (!id || !this.log.length || now === this.saved) return;
    this.saved = now;
    void saveTold(id, this.log).catch((err) => process.stderr.write(`told.json: ${String(err)}\n`));
  }
}
