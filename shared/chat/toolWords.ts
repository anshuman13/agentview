// What a step of a connector or of Mekk's own tools did, in plain words: "Read your calendar", and "Reading your calendar"
// while it runs. The server puts them on the step, so both apps show the same.
export type ToolWords = { did: string; doing: string };

// What a tool's name says, then how it reads once done and while it runs.
const VERBS: Record<string, [did: string, doing: string]> = {
  add: ['Added', 'Adding'],
  approve: ['Approved', 'Approving'],
  archive: ['Archived', 'Archiving'],
  assign: ['Assigned', 'Assigning'],
  call: ['Called', 'Calling'],
  cancel: ['Cancelled', 'Cancelling'],
  change: ['Changed', 'Changing'],
  check: ['Checked', 'Checking'],
  click: ['Clicked', 'Clicking'],
  close: ['Closed', 'Closing'],
  copy: ['Copied', 'Copying'],
  create: ['Created', 'Creating'],
  delete: ['Deleted', 'Deleting'],
  describe: ['Read', 'Reading'],
  download: ['Downloaded', 'Downloading'],
  duplicate: ['Copied', 'Copying'],
  edit: ['Changed', 'Changing'],
  execute: ['Ran', 'Running'],
  export: ['Exported', 'Exporting'],
  fetch: ['Read', 'Reading'],
  find: ['Searched', 'Searching'],
  forward: ['Forwarded', 'Forwarding'],
  get: ['Read', 'Reading'],
  import: ['Imported', 'Importing'],
  insert: ['Added', 'Adding'],
  invite: ['Invited', 'Inviting'],
  list: ['Listed', 'Listing'],
  load: ['Read', 'Reading'],
  mark: ['Marked', 'Marking'],
  merge: ['Merged', 'Merging'],
  modify: ['Changed', 'Changing'],
  move: ['Moved', 'Moving'],
  open: ['Opened', 'Opening'],
  patch: ['Changed', 'Changing'],
  post: ['Posted', 'Posting'],
  query: ['Searched', 'Searching'],
  read: ['Read', 'Reading'],
  remove: ['Removed', 'Removing'],
  reply: ['Replied', 'Replying'],
  resolve: ['Resolved', 'Resolving'],
  respond: ['Replied', 'Replying'],
  retrieve: ['Read', 'Reading'],
  run: ['Ran', 'Running'],
  save: ['Saved', 'Saving'],
  schedule: ['Scheduled', 'Scheduling'],
  search: ['Searched', 'Searching'],
  send: ['Sent', 'Sending'],
  set: ['Changed', 'Changing'],
  show: ['Read', 'Reading'],
  start: ['Started', 'Starting'],
  stop: ['Stopped', 'Stopping'],
  submit: ['Submitted', 'Submitting'],
  suggest: ['Suggested', 'Suggesting'],
  take: ['Took', 'Taking'],
  update: ['Changed', 'Changing'],
  upload: ['Uploaded', 'Uploading'],
  view: ['Read', 'Reading'],
  write: ['Wrote', 'Writing'],
};
const USED: [string, string] = ['Used', 'Using'];
const LOOKS = ['Read', 'Listed', 'Searched'];

// Mekk's own tools, whose names say little. The object follows both verbs.
const OWN: Record<string, [did: string, doing: string, object: string]> = {
  approve_build: ['Approved', 'Approving', 'the build'],
  build: ['Changed', 'Changing', 'the build'],
  chat_search: ['Searched', 'Searching', 'your chats'],
  data_find: ['Searched', 'Searching', 'your data'],
  data_write: ['Changed', 'Changing', 'your data'],
  finance: ['Worked', 'Working', 'on your finances'],
  look_at_page: ['Looked', 'Looking', 'at the open page'],
  look_done: ['Finished', 'Finishing', 'the search'],
  open_file: ['Opened', 'Opening', 'a file'],
  phone_alarm: ['Set', 'Setting', 'an alarm'],
  recap_done: ['Finished', 'Finishing', 'the recap'],
  report_findings: ['Reported', 'Reporting', 'the findings'],
  review_done: ['Finished', 'Finishing', 'the review'],
  run_code: ['Ran', 'Running', 'some code'],
  set_status: ['Said', 'Saying', 'what it does'],
  start_build: ['Started', 'Starting', 'a build'],
  task_blocked: ['Asked', 'Asking', 'you about the task'],
  task_done: ['Finished', 'Finishing', 'the task'],
  travel: ['Worked', 'Working', 'on your trips'],
  wiki_page: ['Read', 'Reading', 'a wiki page'],
  wiki_propose: ['Proposed', 'Proposing', 'a wiki change'],
  wiki_retire: ['Retired', 'Retiring', 'a wiki claim'],
  wiki_search: ['Searched', 'Searching', 'the wiki'],
  write_plan: ['Wrote', 'Writing', 'the plan'],
};

const NAMES: Record<string, string> = { github: 'GitHub', gitlab: 'GitLab', ibkr: 'IBKR', youtube: 'YouTube' };
const SHORT: Record<string, string> = { api: 'API', id: 'ID', pdf: 'PDF', pr: 'PR', sql: 'SQL', ui: 'UI', url: 'URL' };
const LINKS = ['about', 'and', 'by', 'for', 'from', 'in', 'of', 'on', 'to', 'with'];
// Read as one thing without "a".
const UNCOUNTED = ['access', 'code', 'content', 'data', 'help', 'history', 'info', 'information', 'mail', 'metadata'];
// Reading these is reading what is yours, whichever of its tools it was.
const YOURS: Record<string, { object: string; not: string[] }> = {
  gmail: { object: 'your mail', not: ['label', 'labels', 'draft', 'drafts'] },
  'google calendar': { object: 'your calendar', not: [] },
};

// A tool can have any name, also one such as `constructor`.
const of = <T>(table: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

const split = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

function serviceOf(server: string) {
  const words = split(server.replace(/^claude_ai_|^plugin_/, ''));
  const own = words.filter((w, i) => words.findIndex((x) => x.toLowerCase() === w.toLowerCase()) === i);
  return own
    .map((w) => of(NAMES, w.toLowerCase()) ?? (/[A-Z]/.test(w) ? w : w[0].toUpperCase() + w.slice(1)))
    .join(' ');
}

// "issue" becomes "an issue"; more than one, or what can't be counted, stays.
function withArticle(words: string[]) {
  const link = words.findIndex((w) => LINKS.includes(w));
  const last = words[(link < 0 ? words.length : link) - 1];
  if (!last || last.endsWith('s') || UNCOUNTED.includes(last)) return words;
  return [/^[aeio]/.test(words[0]) ? 'an' : 'a', ...words];
}

// The verb of a tool's name, and the words it is about.
function verbOf(all: string[]) {
  const words = all[0] === 'navigate' ? ['open', 'page'] : all;
  const first = of(VERBS, words[0] ?? '');
  // create_or_update_file creates a file.
  if (first) return { verb: first, words: words.slice(words[1] === 'or' ? 3 : 1) };
  // pull_request_read has its verb last.
  const last = of(VERBS, words.at(-1) ?? '');
  return last ? { verb: last, words: words.slice(0, -1) } : { verb: USED, words };
}

function said(tool: string, service: string) {
  const named = [...service.toLowerCase().split(' '), 'browser'];
  let all = split(tool).map((w) => w.toLowerCase());
  // slack_send_message and browser_click name their service again.
  while (all.length > 1 && named.includes(all[0])) all = all.slice(1);
  const { verb, words } = verbOf(all);
  const yours = of(YOURS, service.toLowerCase());
  if (yours && LOOKS.includes(verb[0]) && !words.some((w) => yours.not.includes(w)))
    return { verb: verb[0] === 'Listed' ? VERBS.read : verb, object: yours.object };
  const plain = verb === USED || verb[0] === 'Searched';
  if (!words.length || words.join(' ') === 'public and private')
    return { verb, object: plain ? service : `in ${service}` };
  const object = plain || verb[0] === 'Listed' ? words : withArticle(words);
  return { verb, object: `${object.map((w) => of(SHORT, w) ?? w).join(' ')} in ${service}` };
}

// null for a tool that is not an MCP server's.
export function toolWords(name: string): ToolWords | null {
  const rest = name.startsWith('mcp__') ? name.slice(5) : '';
  if (!rest) return null;
  const at = rest.indexOf('__');
  const [server, tool] = at < 0 ? [rest, ''] : [rest.slice(0, at), rest.slice(at + 2)];
  const own = server === 'agentview' ? of(OWN, tool) : undefined;
  if (own) return { did: `${own[0]} ${own[2]}`, doing: `${own[1]} ${own[2]}` };
  const { verb, object } = said(tool, server === 'agentview' ? 'Mekk' : serviceOf(server));
  return { did: `${verb[0]} ${object}`, doing: `${verb[1]} ${object}` };
}
