import type { SketchAct } from '../../../shared/board/sketch.js';
import type { FindingAnswer } from './findings/answer.js';
import type {
  Account,
  BuildAct,
  ChatRun,
  ClientMessage,
  DesignAct,
  LiveChat,
  PlanAct,
  Provider,
  RestartWait,
  StartHow,
} from '../../../shared/protocol.js';

export type HostRequest =
  | { op: 'hello' }
  | { op: 'tool_call'; id: string; name: string; args: unknown }
  | { op: 'state'; id: string; limit?: number }
  | { op: 'events_before'; id: string; before: string; limit?: number }
  | { op: 'events_around'; id: string; around: string }
  | { op: 'events_after'; id: string; after: string }
  | { op: 'find'; id: string; query: string }
  | { op: 'days'; id: string; zone?: string }
  | { op: 'work'; id: string }
  // A row of it by its id; null when it is gone.
  | { op: 'work_page'; id: string; row: string; before?: string }
  | { op: 'build_flow'; id: string }
  | { op: 'design'; id: string; act: DesignAct }
  | { op: 'plan'; id: string; slug: string; act: PlanAct }
  // A sketch of a card on the Board. Answers which one it is, also for a new one.
  | { op: 'sketch'; card: string; act: SketchAct }
  // The builds of a chat on the engine; without run the one that goes on now.
  | ({ op: 'build'; id: string; run?: string } & BuildAsk)
  | { op: 'build_stop'; run: string }
  | { op: 'crons' }
  | { op: 'cmd'; id: string; msg: ClientMessage }
  | { op: 'open'; sessionId: string }
  | {
      op: 'new';
      cwd: string;
      from: string;
      fork?: string;
      upTo?: string;
      model?: string;
      provider?: Provider;
      text?: string;
      id?: string;
      how?: StartHow;
    }
  | { op: 'new_info'; cwd: string }
  | {
      op: 'job';
      cwd: string;
      title: string;
      prompt: string;
      jobId: string;
      branch: string;
      repo: string;
      paseo: boolean;
      account?: Account;
      provider?: Provider;
    }
  | { op: 'run_end'; id: string; why: string; pr?: string }
  | { op: 'run_drop'; id: string; why: string }
  | { op: 'run_revise'; id: string; text: string }
  | { op: 'close'; id: string }
  | { op: 'rename'; sessionId: string; title: string }
  | { op: 'seen'; row: string }
  // These chats are taken out of the archive.
  | { op: 'restored'; sessions: string[] }
  // Which of these chats have work that is not merged; without sessions, of all archived ones.
  | { op: 'unmerged'; sessions?: string[] }
  // Deletes them for good. Nothing is deleted when one has unmerged work, unless `unmerged` says that may go too.
  | { op: 'delete'; sessions?: string[]; unmerged?: boolean }
  // Deletes the chats that were archived for a week.
  | { op: 'delete_old' }
  // The pinned or the muted chats changed.
  | { op: 'pins' }
  | { op: 'ask'; cwd: string; prompt: string; from?: string; fresh?: boolean }
  | { op: 'mcp_add'; id: string; name: string }
  | { op: 'mcp_login'; id: string; name: string }
  | { op: 'rewind_preview'; id: string; prompt: string }
  | { op: 'changed_since'; id: string; review: string }
  | { op: 'finding'; id: string; action: FindingAnswer; target: string; key?: string }
  // The title of the open chat whose tool wrote this file at this time.
  | { op: 'wrote'; file: string; mtime: number }
  | { op: 'alarm_result'; id: string; ok: boolean; notified?: boolean; weekday?: string; error?: string }
  // The page the user has open beside the chat. away: no app shows the chat.
  | ({ op: 'page_result'; away?: true } & Omit<Extract<ClientMessage, { type: 'look_at_page_result' }>, 'type'>)
  | { op: 'viewers'; counts: Record<string, number>; last: string }
  | { op: 'desktop'; at: number }
  | { op: 'prs_changed'; cwd: string }
  | { op: 'restart'; now: boolean; force: boolean; timeoutMs?: number }
  | { op: 'restart_status' }
  | { op: 'busy' }
  | { op: 'restart_cancel' };

export type BuildAsk =
  | { ask: 'view' | 'history' }
  // Where the files of its design are, which the server reads itself.
  | { ask: 'design' }
  | { ask: 'transcript'; task: number; try?: number; before?: string; limit?: number }
  | { ask: 'act'; act: BuildAct };

export type ChatName = { sessionId: string; title: string };
export type Deleted = { unmerged: ChatName[]; failed: (ChatName & { why: string })[] };

export type Hello = {
  last: string;
  restarting: boolean;
  waitingOn?: RestartWait[];
  chats: LiveChat[];
  runs: ChatRun[];
};
