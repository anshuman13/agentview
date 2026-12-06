import { edited, errorText } from './tasks/engine';
import { hubRetry } from './hubFetch';
import type { ItemFields, ItemRow, Paused, Profile, ScanHealth } from './sync';
import type { Table, Tables } from './wiki/wiki';

export const WIKI_TABLES: Table[] = ['pages', 'facts', 'meetings', 'actions', 'jobs', 'runs', 'chats', 'briefs'];

type SyncStatus = {
  syncing: boolean;
  reconnecting: boolean;
  last: number;
  error: string;
  pending: number;
  saveError: boolean;
  paused: Paused[];
  scans: ScanHealth[];
};
export type Patch = Partial<
  Pick<
    ItemFields,
    | 'title'
    | 'text'
    | 'status'
    | 'at'
    | 'meeting_id'
    | 'rolls'
    | 'rolled_from'
    | 'rank'
    | 'source'
    | 'source_url'
    | 'people'
    | 'spent'
    | 'time_log'
    | 'goal'
    | 'priority'
    | 'tags'
    | 'remind'
    | 'draft'
    | 'assignee'
    | 'snoozed_until'
  >
> & { deleted?: number };
export type Parsed = { title: string; details: string | null; at: number | null };
export type MeetingRef = { id: string; title: string | null } | null;
export type ScanNowName = 'slack' | 'gmail' | 'donecheck:work' | 'donecheck:personal';
export type TranscriptHit = { profile: Profile; id: string; snippet: string };
export type Snapshot = {
  phase: 'locked' | 'unlocking' | 'ready';
  message: string;
  items: ItemRow[];
  sync: SyncStatus;
} & { [K in Table]: Tables[K][] };

export interface AssistantStore {
  readonly kind: 'local' | 'remote';
  subscribe(fn: () => void): () => void;
  snapshot(): Snapshot;
  unlock(): Promise<void>;
  capture(
    text: string,
    type: 'task' | 'note' | 'goal',
    profile: Profile,
    at?: number | null,
    meeting?: MeetingRef,
  ): Promise<ItemRow>;
  update(row: ItemRow, patch: Patch): Promise<void>;
  move(row: ItemRow, profile: Profile, goal?: string | null): Promise<void>;
  editRow<K extends Table>(table: K, row: Tables[K], patch: Partial<Tables[K]>): Promise<void>;
  syncNow(): Promise<void>;
  syncSoon(): Promise<void>;
  parse(text: string, profile: Profile): Promise<Parsed>;
  fetchTranscript(m: { profile: Profile; id: string }, instructions?: string): Promise<number>;
  syncCalendar(fresh?: number): Promise<number>;
  blockTime(row: ItemRow, start: number, end: number, title: string): Promise<void>;
  summarizeSlack(): Promise<number>;
  scanNow(name: ScanNowName): Promise<void>;
  autopilot(patch?: Partial<AutopilotConfig>): Promise<AutopilotState>;
  replyHistory(who: string): Promise<ReplyHistory>;
  sendReply(id: string, edited: boolean, text?: string): Promise<SentReply>;
  skipAsk(id: string): Promise<void>;
  searchTranscripts(query: string, profile?: Profile): Promise<TranscriptHit[]>;
  transcript(m: { profile: Profile; id: string }): Promise<string | null>;
}

export type AutopilotConfig = {
  enabled: boolean;
  auto_send?: boolean;
  dry_run: boolean;
  away: { from: string; to: string; backup: string; note: string };
  escalate: string[];
  manager: string;
  dms: boolean;
  channels?: string[];
  min_confidence: number;
  model: 'sonnet' | 'opus';
};
export type ReplyHistory = { replies: { at: number; line: string }[] };
export type SentReply = { status: 'sent' | 'dry' | 'answered' | 'changed'; url: string | null };
export type AutopilotReply = {
  id: string;
  who: string | null;
  chat: string | null;
  tier: string | null;
  confidence: number | null;
  status: string;
  text: string | null;
  url: string | null;
  at: number;
};
export type AutopilotState = {
  config: AutopilotConfig;
  mode: 'off' | 'assist' | 'away';
  watched: string[];
  covered: string[];
  push: { from: number; to: number };
  texts: { hold: string; marker: string } | null;
  scan: ScanHealth | null;
  cost: {
    at: number;
    input: number;
    output: number;
    cache_read: number;
    cache_write: number;
    usd: number;
    turns: number;
  } | null;
  spend?: { today: HubSpend; week: HubSpend & { jobs?: Record<string, number> } };
  replies: AutopilotReply[];
};
type HubSpend = { usd: number; models: { model: string; usd: number; tokens: number; runs: number }[] };

export const transcriptPath = (m: { profile: Profile; id: string }) =>
  `/transcript?profile=${m.profile}&id=${encodeURIComponent(m.id)}`;

// A meeting without stored transcript text answers 404.
export async function transcriptOf(resp: Response) {
  if (resp.status === 404) return null;
  const data = await resp.json().catch(() => null);
  if (!resp.ok) throw new Error(data?.error || `Hub returned HTTP ${resp.status}`);
  return typeof data?.text === 'string' ? data.text : null;
}

export abstract class BaseStore {
  private subs = new Set<() => void>();
  private snap: Snapshot;
  private running: Promise<void> | null = null;
  private again = false;
  private wake: (() => void) | null = null;

  constructor(phase: Snapshot['phase']) {
    this.snap = {
      phase,
      message: '',
      items: [],
      sync: {
        syncing: false,
        reconnecting: false,
        last: 0,
        error: '',
        pending: 0,
        saveError: false,
        paused: [],
        scans: [],
      },
      pages: [],
      facts: [],
      meetings: [],
      actions: [],
      jobs: [],
      runs: [],
      chats: [],
      briefs: [],
    };
  }

  subscribe = (fn: () => void) => {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  };

  snapshot = () => this.snap;

  protected set(patch: Partial<Snapshot>) {
    this.snap = { ...this.snap, ...patch };
    this.subs.forEach((fn) => fn());
  }

  // A sync tick repeats the same status most of the time; only a change re-renders the app.
  protected setSync(patch: Partial<SyncStatus>) {
    const cur = this.snap.sync as Record<string, unknown>;
    if (Object.entries(patch).every(([k, v]) => v === cur[k] || JSON.stringify(v) === JSON.stringify(cur[k]))) return;
    this.set({ sync: { ...this.snap.sync, ...patch } });
  }

  protected get ready() {
    return this.snap.phase === 'ready';
  }

  // Wiki and meeting rows stay in memory until their sync lands; an edit to a row not held yet adds it.
  editRow = async <K extends Table>(table: K, row: Tables[K], patch: Partial<Tables[K]>) => {
    const rows = this.snap[table] as Tables[K][];
    const at = rows.findIndex((r) => r.profile === row.profile && r.id === row.id);
    const next = edited(at < 0 ? row : rows[at], patch, Date.now());
    this.set({ [table]: at < 0 ? [...rows, next] : rows.map((r, i) => (i === at ? next : r)) } as Partial<Snapshot>);
  };

  // Resolves true when it pushed or pulled any row.
  protected abstract syncOnce(): Promise<boolean>;
  protected abstract refresh(tables?: string[]): Promise<void>;

  // For a foreground or online event, where no local change waits: joins the running sync instead of adding one.
  syncSoon = (): Promise<void> => this.running ?? this.syncNow();

  // A call while a sync runs resolves after one more full sync, so it sees the changes made before the call.
  syncNow = (): Promise<void> => {
    if (!this.ready) return Promise.resolve();
    if (this.running) {
      this.again = true;
      this.wake?.();
      return this.running;
    }
    return (this.running = this.loop().finally(() => (this.running = null)));
  };

  private async loop() {
    this.setSync({ syncing: true });
    let last = 0;
    let failures = 0;
    try {
      do {
        this.again = false;
        let changed = true;
        try {
          changed = await this.syncOnce();
          failures = 0;
          if (this.ready) last = Date.now();
        } catch (err) {
          last = 0;
          const wait = hubRetry(failures, err);
          if (wait !== null && this.ready) {
            failures++;
            this.again = true;
            this.setSync({ reconnecting: true });
            await this.pause(wait);
          } else if (this.ready) this.setSync({ error: errorText(err) });
        }
        if (changed) await this.refresh().catch(() => {});
      } while (this.again && this.ready);
    } finally {
      this.setSync({ syncing: false, reconnecting: false, ...(last && { last, error: '' }) });
    }
  }

  // A retry waits here inside the running sync, so the interval joins it and a manual sync cuts the wait short.
  private pause(ms: number) {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.wake = () => (clearTimeout(timer), resolve());
    }).finally(() => (this.wake = null));
  }
}
