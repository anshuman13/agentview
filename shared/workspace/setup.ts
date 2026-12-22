// What GET /api/setup returns: the parts AgentView needs, with their state. Clients show only the rows that are not ok.

export type SetupState = 'ok' | 'missing' | 'expired' | 'failing';

// What the row's one button does; value depends on kind:
// signin: a login id for POST /api/signin, which answers with a SignIn.
// terminal: a command to run in a terminal on the server's Mac (a client without one shows or copies it).
// post: a path to POST without a body on this server, then read the setup again.
// connectors: the Claude account (main, alt, alt2) whose claude.ai connectors to open.
// page: a page of the client: 'macs', the Mac address in Settings, or 'models', the Claude accounts there.
// recheck: empty; read the setup again.
export type SetupAction = {
  label: string;
  kind: 'signin' | 'terminal' | 'post' | 'connectors' | 'page' | 'recheck';
  value: string;
};

// id: claude:<account>, same-account (two of them hold one account), codex, openrouter, folder, hub, phone or scan:<name>. text is one sentence. A row that is ok has no action.
export type SetupRow = { id: string; state: SetupState; text: string; action?: SetupAction };

// GET /api/setup/accounts: the Claude accounts of the server's Mac, each with the login id for POST /api/signin and who it
// is signed in as. slot is the account's name in AgentView, such as Work. same says which other slots hold this account.
// The emails are shown in the apps and never logged.
export type ClaudeAccount = {
  id: string;
  slot: string;
  state: 'in' | 'lost' | 'none';
  email?: string;
  org?: string;
  same?: string;
};
export type ClaudeAccounts = { mac: string; accounts: ClaudeAccount[] };

// One sign-in the server runs through the provider's CLI. Open url in a browser. paste: the page then shows a code to send
// with POST /api/signin/code. Without paste, userCode is typed on the page and GET /api/signin tells when it is done.
// slot: the name of the Claude account it signs in.
export type SignIn = {
  id: string;
  slot?: string;
  state: 'waiting' | 'done' | 'failed';
  paste: boolean;
  url?: string;
  userCode?: string;
  error?: string;
};
