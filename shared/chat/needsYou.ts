import type { LiveChat } from '../protocol';

// What a chat says in every list of both apps, and the order of what needs you.
// shared/fixtures/needs-you.json holds the cases; the desktop and phone suites run the same ones.

export type NeedsState = 'needs' | 'later' | 'failed' | 'finished' | 'running';
// An open chat, or a closed one with only its marks. A build is one row: its chat.
export type NeedsRow = Pick<LiveChat, 'id' | 'title' | 'lastActive'> &
  Partial<Pick<LiveChat, 'pending' | 'later' | 'failed' | 'unseen' | 'running' | 'agents' | 'commands' | 'stalled'>> & {
    run?: Partial<NonNullable<LiveChat['run']>>;
  };

export function needsState(c: NeedsRow): NeedsState | null {
  if (c.pending || c.run?.needsYou) return 'needs';
  if (c.later) return 'later';
  if (c.failed) return 'failed';
  const build = c.run?.kind === 'build' ? c.run.state : undefined;
  if (c.running || c.agents || c.commands || build === 'running') return c.stalled ? null : 'running';
  // A paused build that does not need you goes on by itself, so it has not finished.
  return c.unseen && build !== 'paused' ? 'finished' : null;
}

const ORDER: NeedsState[] = ['needs', 'later', 'failed', 'finished', 'running'];

// The longest wait first and what you put off last, the soonest first, then the newest failed and finished ones, then running by title, so its rows do not move.
// A failed chat you have seen is left out.
export function needsYou<T extends NeedsRow>(chats: T[]): { chat: T; state: NeedsState }[] {
  const within = (state: NeedsState, a: T, b: T) => {
    if (state === 'needs') return a.lastActive - b.lastActive;
    if (state === 'later') return (a.later ?? 0) - (b.later ?? 0);
    return state === 'running' ? (a.title < b.title ? -1 : a.title > b.title ? 1 : 0) : b.lastActive - a.lastActive;
  };
  return chats
    .flatMap((chat) => {
      const state = needsState(chat);
      return state && (state !== 'failed' || chat.unseen) ? [{ chat, state }] : [];
    })
    .sort(
      (a, b) =>
        ORDER.indexOf(a.state) - ORDER.indexOf(b.state) ||
        within(a.state, a.chat, b.chat) ||
        (a.chat.id < b.chat.id ? -1 : 1),
    );
}

// The chat the line above the box names after the last answer in `here`: the first other one that waits. None while
// `here` itself still waits.
export function nextWaiting<T extends NeedsRow>(chats: T[], here: string): T | null {
  const waits = needsYou(chats).flatMap(({ chat, state }) => (state === 'needs' ? [chat] : []));
  return waits.some((c) => c.id === here) ? null : (waits[0] ?? null);
}
