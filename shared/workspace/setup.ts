// What GET /api/setup returns: the parts AgentView needs, with their state. Clients show only the rows that are not ok.

export type SetupState = 'ok' | 'missing' | 'expired' | 'failing';

// What the row's one button does; value depends on kind:
// terminal: a command to run in a terminal on the server's Mac (a client without one shows or copies it).
// post: a path to POST without a body on this server, then read the setup again.
// connectors: the Claude account (main, alt, alt2) whose claude.ai connectors to open.
// page: a page of the client; only 'macs', the Mac address in Settings.
// recheck: empty; read the setup again.
export type SetupAction = {
  label: string;
  kind: 'terminal' | 'post' | 'connectors' | 'page' | 'recheck';
  value: string;
};

// id: claude:<account>, codex, openrouter, folder, hub, phone or scan:<name>. text is one sentence. A row that is ok has no action.
export type SetupRow = { id: string; state: SetupState; text: string; action?: SetupAction };
