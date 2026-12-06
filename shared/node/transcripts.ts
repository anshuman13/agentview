// Claude Code deletes transcripts older than `cleanupPeriodDays` (default 30) when it starts, pinned and binned chats
// included. AgentView keeps chats until the user deletes them, so every SDK query passes this as flag settings.
export const KEEP_TRANSCRIPTS = { cleanupPeriodDays: 36_500 };
