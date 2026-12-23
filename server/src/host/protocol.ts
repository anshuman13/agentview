import type {
  Account,
  ChatRun,
  ClientMessage,
  DesignAct,
  LiveChat,
  PlanAct,
  Provider,
  RestartWait,
} from '../../../shared/protocol.js';

export type HostRequest =
  | { op: 'hello' }
  | { op: 'tool_call'; id: string; name: string; args: unknown }
  | { op: 'state'; id: string; limit?: number }
  | { op: 'events_before'; id: string; before: string; limit?: number }
  | { op: 'build_flow'; id: string }
  | { op: 'design'; id: string; act: DesignAct }
  | { op: 'plan'; id: string; slug: string; act: PlanAct }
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
    }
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
  | { op: 'ask'; cwd: string; prompt: string; from?: string; fresh?: boolean }
  | { op: 'mcp_add'; id: string; name: string }
  | { op: 'mcp_login'; id: string; name: string }
  | { op: 'rewind_preview'; id: string; prompt: string }
  | { op: 'alarm_result'; id: string; ok: boolean; notified?: boolean; weekday?: string; error?: string }
  | { op: 'viewers'; counts: Record<string, number>; last: string }
  | { op: 'desktop'; at: number }
  | { op: 'prs_changed'; cwd: string }
  | { op: 'restart'; now: boolean; force: boolean; timeoutMs?: number }
  | { op: 'restart_status' }
  | { op: 'restart_cancel' };

export type Hello = {
  last: string;
  restarting: boolean;
  waitingOn?: RestartWait[];
  chats: LiveChat[];
  runs: ChatRun[];
};
