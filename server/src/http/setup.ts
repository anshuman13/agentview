import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PROFILE_ACCOUNT } from '../../../shared/protocol.js';
import type { ScanHealth } from '../../../shared/hub/types.js';
import { neverStore } from '../../../shared/wiki/neverStore.js';
import type { ClaudeAccounts, SetupAction, SetupRow } from '../../../shared/workspace/setup.js';
import { provider, providerIds } from '../agent/registry.js';
import type { ProviderLogin } from '../agent/types.js';
import { hubConfigured, hubRunsHere, hubScans } from '../integrations/assistant.js';
import { notePhone, phoneSeen } from '../presence.js';
import { homeRelative, shellPath } from '../settings.js';
import { workspaceDirs } from '../workspace/files.js';
import { claudeAccounts, sameAccountRow } from './claudeAccounts.js';
import { macLabel } from './macs.js';

export type Setup = {
  logins: ProviderLogin[];
  folder: { found: boolean; root: string };
  hub: { state: 'ok' | 'missing' | 'failing'; here: boolean; scans: ScanHealth[]; paused: string[] };
  phone: boolean;
};

const terminal = (label: string, value: string): SetupAction => ({ label, kind: 'terminal', value });
const signIn = (id: string): SetupAction => ({ label: 'Sign in', kind: 'signin', value: id });

function providerRows(logins: ProviderLogin[]): SetupRow[] {
  const rows = logins.flatMap(({ id, name, state }): SetupRow[] => {
    if (state === 'none') return [];
    if (state === 'in') return [{ id, state: 'ok', text: `${name} is signed in` }];
    return [{ id, state: 'expired', text: `${name} is signed out`, action: signIn(id) }];
  });
  if (rows.length) return rows;
  return logins.slice(0, 1).map(({ id }) => ({
    id,
    state: 'missing',
    text: 'No provider is signed in, so chats cannot start',
    action: signIn(id),
  }));
}

function folderRow({ found, root }: Setup['folder']): SetupRow {
  if (found) return { id: 'folder', state: 'ok', text: 'A project folder is set up' };
  return {
    id: 'folder',
    state: 'missing',
    text: `There is no project folder in ${homeRelative(root)}`,
    action: terminal('Open folder', `mkdir -p ${shellPath(root)} && open ${shellPath(root)}`),
  };
}

const HUB_DOC = fileURLToPath(new URL('../../../docs/assistant.md', import.meta.url));

function hubRow({ state, here }: Setup['hub']): SetupRow {
  if (state === 'ok') return { id: 'hub', state, text: 'Mordin answers' };
  if (state === 'missing')
    return {
      id: 'hub',
      state,
      text: 'Mordin is not set up, so tasks and meetings do not sync',
      action: terminal('Read how', `open -t ${shellPath(HUB_DOC)}`),
    };
  return {
    id: 'hub',
    state,
    text: 'Mordin does not answer, so tasks and meetings do not sync',
    action: here
      ? terminal('Restart Mordin', 'launchctl kickstart -k gui/$(id -u)/no.pradhan.assistant')
      : { label: 'Check again', kind: 'recheck', value: '' },
  };
}

const SCAN_NAME: Record<string, string> = {
  slack: 'The Slack scan',
  gmail: 'The Gmail scan',
  'donecheck:work': 'The work done check',
  'donecheck:personal': 'The personal done check',
  'calendar:work': 'The work calendar',
  'calendar:personal': 'The personal calendar',
};

const REASON_CHARS = 160;

// The first line of the hub's error. One that holds a key or an address is left out.
function reason(error: string) {
  const line = error.trim().split('\n')[0];
  if (!line || neverStore(error)) return '';
  return `: ${line.length > REASON_CHARS ? `${line.slice(0, REASON_CHARS)}…` : line}`;
}

// The phone's SyncScan.bad, except that a scan held at a usage limit goes on by itself and is not a stalled one.
function scanFault(h: ScanHealth, paused: string[]) {
  if (h.missing) return null;
  const ok = h.ok ?? 0;
  if (h.error !== undefined && (h.failed ?? 0) >= ok) return 'failed';
  const held = paused.includes(h.scan) || paused.includes(h.scan.split(':')[0]);
  return (h.stalled ?? 0) > ok && !held ? 'has stopped' : null;
}

// What the calendar connector or its provider says when the account has to be connected again.
const SIGNED_OUT = /\b(sign(ed)?[ -]?(in|out)|log(ged)?[ -]?(in|out)|expired|unauthori[sz]ed|authenticat\w*|401)\b/i;

function scanRow(h: ScanHealth, paused: string[]): SetupRow[] {
  const fault = scanFault(h, paused);
  if (!fault) return [];
  const name = SCAN_NAME[h.scan] ?? `The ${h.scan} scan`;
  const why = fault === 'failed' ? reason(h.error ?? '') : '';
  const id = `scan:${h.scan}`;
  if (!h.scan.startsWith('calendar:')) {
    const value = `/api/assistant/scan?name=${encodeURIComponent(h.scan)}`;
    return [
      { id, state: 'failing', text: `${name} ${fault}${why}`, action: { label: 'Try again', kind: 'post', value } },
    ];
  }
  const value = h.scan === 'calendar:personal' ? PROFILE_ACCOUNT.personal : PROFILE_ACCOUNT.work;
  if (fault === 'failed' && SIGNED_OUT.test(h.error ?? '')) {
    const action: SetupAction = { label: 'Sign in', kind: 'connectors', value };
    return [{ id, state: 'expired', text: `${name} needs you to sign in`, action }];
  }
  const action: SetupAction = { label: 'Reconnect', kind: 'connectors', value };
  return [{ id, state: 'failing', text: `${name} does not sync${why}`, action }];
}

const phoneRow = (seen: boolean): SetupRow =>
  seen
    ? { id: 'phone', state: 'ok', text: 'The phone app has connected' }
    : {
        id: 'phone',
        state: 'missing',
        text: 'The phone app has never connected',
        action: { label: 'Show address', kind: 'page', value: 'macs' },
      };

export const setupRows = (s: Setup): SetupRow[] => [
  ...providerRows(s.logins),
  ...[sameAccountRow(s.logins)].filter((r) => r !== null),
  folderRow(s.folder),
  hubRow(s.hub),
  phoneRow(s.phone),
  ...s.hub.scans.flatMap((h) => scanRow(h, s.hub.paused)),
];

// The folders Workspace lists.
function hasProject(root: string) {
  try {
    return readdirSync(root, { withFileTypes: true }).some((d) => d.isDirectory() && !d.name.startsWith('.'));
  } catch {
    return false;
  }
}

async function readHub(): Promise<Setup['hub']> {
  const here = hubRunsHere();
  try {
    return { state: 'ok', here, ...(await hubScans()) };
  } catch {
    return { state: hubConfigured() ? 'failing' : 'missing', here, scans: [], paused: [] };
  }
}

// The phone uses one Mac, so the others are asked until one says it has connected there; that answer is kept.
async function readPhone(elsewhere: () => Promise<boolean>) {
  if (phoneSeen()) return true;
  const seen = await elsewhere().catch(() => false);
  if (seen) notePhone();
  return seen;
}

const readLogins = async () => (await Promise.all(providerIds().map((id) => provider(id).logins()))).flat();

export const loginOf = async (id: string) => (await readLogins()).find((l) => l.id === id && l.run);

export const readClaudeAccounts = async (): Promise<ClaudeAccounts> => ({
  mac: macLabel(),
  accounts: claudeAccounts(await provider('claude').logins()),
});

export async function readSetup(phoneElsewhere: () => Promise<boolean>): Promise<SetupRow[]> {
  const roots = workspaceDirs();
  const [logins, hub, phone] = await Promise.all([readLogins(), readHub(), readPhone(phoneElsewhere)]);
  return setupRows({
    logins,
    folder: { found: roots.some(hasProject), root: roots[0] ?? '~/workspace' },
    hub,
    phone,
  });
}
