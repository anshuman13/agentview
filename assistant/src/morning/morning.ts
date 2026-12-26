import type { Database } from 'bun:sqlite';
import { banner } from '../../../shared/node/banner.js';
import { pushNtfy } from '../../../shared/node/ntfy.js';
import { view } from '../../../shared/node/pushPayload.js';
import type { MorningChats } from '../../../shared/hub/types.js';
import { DAY, dayStart } from '../../../shared/time.js';
import { getMeta, type Profile, pruneMeta, setMeta } from '../core/db.js';
import { loop } from '../core/once.js';
import { applyChanges } from '../core/sync.js';
import { inWeekHours } from '../core/time.js';
import { reviewTask } from '../jobs/remind.js';
import { dropNight } from '../slack/hold.js';
import { readJson } from '../thread/card.js';
import { type Pick, pick, summedUp } from './pick.js';
import { briefId, madeKey, nightFrom } from './told.js';

const KEEP = 60 * DAY;
// biome-ignore lint/style/noProcessEnv: the server on this Mac, read per call; tests pass their own
const server = () => process.env.AGENTVIEW_URL ?? 'http://127.0.0.1:7777';

type Words = { title: string; text: string };
// What is still to be sent, kept until the phone's push went out.
const wordsKey = (now: number) => `brieftext:${briefId(now)}`;

// The one notification: what waits first, and the rest in one sentence. Null when nothing waits.
export function words(picked: Pick[], built: string[]): Words | null {
  const [first, ...more] = picked;
  if (!first) return null;
  const rest = more.length ? `Then ${more.map((p) => p.next).join(more.length > 1 ? ', and ' : '')}` : first.why;
  const made = built.length ? ` ${built.join(' and ')} ${built.length > 1 ? 'are' : 'is'} built.` : '';
  return { title: first.lead, text: `${rest.replace(/[.]$/, '')}.${made}`.trim() };
}

async function readChats(now: number): Promise<MorningChats> {
  const none = { chats: [], built: [] };
  const res = await fetch(`${server()}/api/morning?since=${nightFrom(now)}`, {
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => none)) as MorningChats) : none;
}

function prune(db: Database, now: number) {
  pruneMeta(db, 'brief:', now - 2 * DAY);
  const old = db
    .prepare("SELECT id, profile FROM briefs WHERE deleted = 0 AND kind IN ('morning', 'slack') AND to_at < ?")
    .all(now - KEEP) as { id: string; profile: Profile }[];
  applyChanges(
    db,
    old.map((b) => ({
      table: 'briefs',
      id: b.id,
      profile: b.profile,
      deleted: true,
      updated_at: now,
      fields: { text: null, rows: null },
    })),
  );
}

// A quiet day has its brief too, with no rows. The chats are in each profile's row, so either one alone has them.
function save(db: Database, profiles: Profile[], picked: Pick[], text: string, now: number) {
  const rows = (profile: Profile) =>
    picked
      .filter((p) => p.profile === profile || p.key === 'chats')
      .map(({ profile: _, lead: __, next: ___, ...entry }) => entry);
  applyChanges(
    db,
    profiles.map((profile) => ({
      table: 'briefs',
      id: briefId(now),
      profile,
      updated_at: now,
      fields: { kind: 'morning', text, rows: JSON.stringify(rows(profile)), from_at: dayStart(now), to_at: now },
    })),
  );
}

export type Tell = { push: typeof pushNtfy; mac: (title: string, text: string) => void };
const tellMe: Tell = {
  push: pushNtfy,
  mac: (title, text) => banner(title, '', text, `${server()}/?view=home`),
};

// From 08:00 the day gets one brief and one notification, for all that waits and all that happened in the night. The
// weekend leaves out work. When the hub was down it comes later that day.
export async function morning(db: Database, now = Date.now(), tell = tellMe, chats = readChats) {
  if (!inWeekHours(now, 8, 17, true)) return null;
  const extra = { kind: 'needs' as const, target: view('brief') };
  if (!getMeta(db, madeKey(now))) {
    prune(db, now);
    const profiles: Profile[] = inWeekHours(now, 0, 24) ? ['work', 'personal'] : ['personal'];
    const waits = await chats(now);
    const picked = pick(db, profiles, waits, now);
    for (const m of profiles.flatMap((p) => summedUp(db, p, now))) reviewTask(db, m, now);
    const said = words(picked, waits.built);
    save(db, profiles, picked, said?.title ?? 'Nothing waits for you', now);
    setMeta(db, madeKey(now), String(now));
    dropNight(db, now);
    if (!said) return null;
    setMeta(db, wordsKey(now), JSON.stringify(said));
    tell.mac(said.title, said.text);
  }
  const unsent = readJson<Words>(getMeta(db, wordsKey(now)) ?? null) as Words | null;
  if (!unsent) return null;
  if (!(await tell.push(unsent.title, '', unsent.text, '', '', extra).catch(() => false))) return null;
  db.prepare("DELETE FROM meta WHERE key LIKE 'brieftext:%'").run();
  return unsent;
}

export function startMorning(db: () => Database, every = 60_000) {
  loop('brief', every, () => morning(db()));
}
