import { readFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ACCOUNT_LABEL, type Account, type Provider, type PublicSettings } from '../../shared/protocol.js';
import { hideableIds } from '../../shared/workspace/featureUse.js';
import { profileOfPath } from '../../shared/workspace/workspace.js';
import { readJsonSync, writeJson } from '../../shared/node/json.js';

// biome-ignore lint/style/noProcessEnv: test-setup.ts and sandbox.sh set it before any import
export const SETTINGS_FILE = process.env.AGENTVIEW_SETTINGS ?? path.join(os.homedir(), '.mekk/settings.json');

// owner: the name in auto-replies. hubUrl: how phones and other Macs reach the hub. financeUrl: the mini's server for
// the Finance page, default the hub's host on port 7777. deployUrl: the base URL of the deploy
// service; empty turns Deploy off. accountLabels: names for the Claude accounts. roots: the folders holding repos.
// personalRoot: the folder whose chats use the personal profile and account, also a root; empty means all work.
// defaultProvider: what a new chat runs on when the client does not pick one. featureUse: whether this Mac counts which features are used. hiddenFeatures: the ids the user hid from the app.
// phoneAddress: the phone's address on the private network, for installing new phone builds over adb; empty turns that off.
// hubBackup: whether this Mac keeps the daily backup of the hub.
// buildEngine: whether new Claude builds run on the engine, one agent session per task, in place of the loop in one chat.
// macLabel: the name this Mac shows in place of its hostname; empty uses the hostname.
export type UnattendedLimits = { allowWrite: string[]; allowedDomains: string[] };

// unattended: what a scheduled coding chat may write and fetch, besides its worktree.
export type Settings = {
  unattended: UnattendedLimits;
  owner: string;
  hubUrl: string;
  financeUrl: string;
  deployUrl: string;
  accountLabels: Partial<Record<Account, string>>;
  roots: string[];
  personalRoot: string;
  defaultProvider: Provider;
  featureUse: boolean;
  hiddenFeatures: string[];
  macLabel: string;
  phoneAddress: string;
  hubBackup: boolean;
  buildEngine: boolean;
  ask: Partial<AskSettings>;
};

// ask: the loopback ask endpoint. port is read at start (0 turns it off), model and perHour per request.
export type AskSettings = { port: number; model: string; perHour: number };

export const ASK_DEFAULTS: AskSettings = { port: 7791, model: 'haiku', perHour: 60 };

export const UNATTENDED_DOMAINS = ['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org'];

export const EMPTY_SETTINGS: Settings = {
  unattended: { allowWrite: [], allowedDomains: UNATTENDED_DOMAINS },
  owner: '',
  hubUrl: '',
  financeUrl: '',
  deployUrl: '',
  accountLabels: {},
  roots: ['~/workspace'],
  personalRoot: '',
  defaultProvider: 'claude',
  featureUse: false,
  hiddenFeatures: [],
  macLabel: '',
  phoneAddress: '',
  hubBackup: false,
  buildEngine: true,
  ask: {},
};

// Paths go to the hub Mac relative to the home folder, so they resolve under its own home.
export const homeRelative = (p: string) =>
  p === os.homedir() || p.startsWith(`${os.homedir()}/`) ? `~${p.slice(os.homedir().length)}` : p;
// A path as a shell word, with a leading ~ left outside the quotes so the shell expands it.
export function shellPath(p: string) {
  const [, home, rest] = /^(~\/)?(.*)$/s.exec(homeRelative(p)) ?? ['', '', p];
  return `${home ?? ''}${/^[\w./-]+$/.test(rest) ? rest : `'${rest.replaceAll("'", `'\\''`)}'`}`;
}

export const expandHome = (p: string) => p.replace(/^~(?=\/|$)/, os.homedir());
const resolveHome = (dir: string) => path.resolve(expandHome(dir));

export const personalRoot = (s = loadSettings()) => (s.personalRoot ? resolveHome(s.personalRoot) : '');

// Read once: the personal root decides each folder's profile for the life of the process.
let personal: string | undefined;
export const profileOf = (cwd: string) => {
  personal ??= personalRoot();
  return profileOfPath(cwd, personal);
};

export const workspaceRoots = (s = loadSettings()) => [
  ...new Set([...s.roots.map(resolveHome), personalRoot(s)].filter(Boolean)),
];

const strings = (v: unknown, fallback: string[], name: string, log: (line: string) => void) => {
  if (v === undefined) return fallback;
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v as string[];
  log(`settings: unattended.${name} is not a list of strings, using the default`);
  return fallback;
};

const reachesThisMac = (d: string) =>
  /^(\*|localhost|(.+\.)?(localhost|local|netbird\.cloud))$/i.test(d) || net.isIP(d.replace(/^\[|\]$/g, '')) > 0;

// The limits of an unattended chat. Domains that reach this Mac or its NetBird peers are dropped, so the chat cannot call the server or the hub.
export function unattendedLimits(raw: unknown, log: (line: string) => void = console.error): UnattendedLimits {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const domains = strings(o.allowedDomains, UNATTENDED_DOMAINS, 'allowedDomains', log);
  const dropped = domains.filter(reachesThisMac);
  if (dropped.length) log(`settings: unattended.allowedDomains dropped ${dropped.join(', ')}`);
  return {
    allowWrite: strings(o.allowWrite, [], 'allowWrite', log).map(resolveHome),
    allowedDomains: domains.filter((d) => !reachesThisMac(d)),
  };
}

const wholeIn = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

export function askSettings(s: Pick<Settings, 'ask'> = loadSettings()): AskSettings {
  const o = (s.ask && typeof s.ask === 'object' ? s.ask : {}) as Record<string, unknown>;
  return {
    port: wholeIn(o.port, 0, 65535) ? (o.port as number) : ASK_DEFAULTS.port,
    model: typeof o.model === 'string' && o.model.trim() ? o.model.trim() : ASK_DEFAULTS.model,
    perHour: wholeIn(o.perHour, 1, 100_000) ? (o.perHour as number) : ASK_DEFAULTS.perHour,
  };
}

export const loadSettings = (): Settings => ({
  ...EMPTY_SETTINGS,
  ...readJsonSync<Partial<Settings>>(SETTINGS_FILE, {}),
});

// loadSettings falls back to the defaults when the file does not parse, so a save then would replace every setting:
// refuse instead and leave the file for the user to fix.
export async function saveSettings(s: Settings) {
  let raw: string | null = null;
  try {
    raw = readFileSync(SETTINGS_FILE, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  if (raw !== null) {
    try {
      JSON.parse(raw);
    } catch {
      throw new Error(`${SETTINGS_FILE} does not parse; fix or remove it before saving settings`);
    }
  }
  // Left out while it is the default, so a saved file does not hold back a later default.
  const { buildEngine, ...rest } = s;
  const engine = buildEngine === EMPTY_SETTINGS.buildEngine ? {} : { buildEngine };
  await writeJson(SETTINGS_FILE, { ...rest, ...engine }, { pretty: true });
}

export const ownerName = () => loadSettings().owner || 'the owner';

export const deployUrl = () => loadSettings().deployUrl.replace(/\/+$/, '');

export const accountLabels = (s = loadSettings()): Record<Account, string> => ({
  ...ACCOUNT_LABEL,
  ...s.accountLabels,
});

export const applyAccountLabels = () => Object.assign(ACCOUNT_LABEL, accountLabels());

export const publicSettings = (): PublicSettings => ({
  deploy: !!deployUrl(),
  accountLabels: accountLabels(),
  personalRoot: personalRoot(),
  defaultProvider: loadSettings().defaultProvider,
  featureUse: loadSettings().featureUse,
  hiddenFeatures: hideableIds(loadSettings().hiddenFeatures),
  roots: workspaceRoots().map((r) => path.basename(r)),
  macLabel: loadSettings().macLabel,
});
