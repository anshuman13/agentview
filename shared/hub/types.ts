// Shapes the hub sends to the web app.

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
