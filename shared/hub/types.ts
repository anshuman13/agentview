// Shapes the hub sends to its clients.

export type AutopilotAway = { from: string; to: string; backup: string; note: string };

// The Slack autopilot settings as the hub stores and returns them (saveAutopilot fills every field).
export type AutopilotConfig = {
  enabled: boolean;
  auto_send: boolean;
  dry_run: boolean;
  away: AutopilotAway;
  escalate: string[];
  manager: string;
  dms: boolean;
  channels?: string[];
  min_confidence: number;
  model: 'sonnet' | 'opus';
  // When this try, or this time of real replies, began. The hub sets it.
  since: number;
};

export type ScanHealth = {
  scan: string;
  ok?: number;
  counts?: Record<string, number>;
  error?: string;
  failed?: number;
  stalled?: number;
  missing?: boolean;
};

// Every signed in Claude account is at its usage limit, until the first one is free again. waits is what the hub runs
// then, in that order: since is when it began to wait, due when it should have run or will.
export type FullWait = { what: string; since?: number; due?: number };
export type FullAccounts = { until: number; accounts: number; waits: FullWait[] };

// What the server tells the hub for the morning (GET /api/morning): the chats that wait for you, longest first, and the
// builds that were built since the evening before. ask changes when a chat asks something else.
export type MorningChats = { chats: { id: string; title: string; ask: string; question: boolean }[]; built: string[] };
