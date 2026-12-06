import {
  ACCOUNT_LABEL,
  EFFORT_LABEL,
  PERMISSION_MODES,
  type Account,
  type Effort,
  type Provider,
} from '../protocol.js';
import { BUILD_COMMAND } from '../build/build.js';

// What each provider fixes: its name, how its use is billed and the permission modes it offers.
export type Billing = 'usd' | 'none' | 'plan';
export type ModeOption = { value: string; label: string; detail: string };

const LABEL: Record<Provider, string> = { claude: 'Claude', openrouter: 'OpenRouter', codex: 'Codex' };
const BILLING: Record<Provider, Billing> = { claude: 'usd', openrouter: 'none', codex: 'plan' };

const CLAUDE_MODES: Record<(typeof PERMISSION_MODES)[number], Omit<ModeOption, 'value'>> = {
  default: { label: 'Default', detail: 'Ask before edits and risky commands' },
  acceptEdits: { label: 'Accept edits', detail: 'Edit files without asking, ask for the rest' },
  plan: { label: 'Plan', detail: 'Read and plan, no edits' },
  auto: { label: 'Auto', detail: 'Claude runs what is safe and asks only for risky actions' },
  dontAsk: { label: "Don't ask", detail: 'Deny anything not pre-approved' },
};

const CODEX_MODES: ModeOption[] = [
  { value: 'default', label: 'Default', detail: 'Ask before edits and commands that write, network off' },
  { value: 'auto', label: 'Auto', detail: 'Edit and run commands, network on' },
  { value: 'readOnly', label: 'Read only', detail: 'Read files, no edits' },
];

// A chat with no provider runs on Claude.
export const providerLabel = (p?: Provider) => LABEL[p ?? 'claude'];
// Whose plan limits a chat runs on: the provider, and for Claude the account.
export const limitLabel = (p?: Provider, account?: Account) =>
  p && p !== 'claude' ? LABEL[p] : account ? `Claude ${ACCOUNT_LABEL[account]}` : 'Claude';
export const billing = (p?: Provider): Billing => BILLING[p ?? 'claude'];

// The codicon for a provider on web rows (build rows, the usage strip); a chat with no provider runs on Claude.
const ICON: Record<Provider, string> = { claude: 'sparkle', codex: 'code', openrouter: 'globe' };
export const providerIcon = (p?: Provider) => ICON[p ?? 'claude'];

// The mark a row shows before its time for a chat that is not on Claude.
export const providerMark = (p?: Provider) => (p && p !== 'claude' ? LABEL[p] : undefined);

export const providerModes = (p?: Provider): ModeOption[] =>
  p === 'codex' ? CODEX_MODES : PERMISSION_MODES.map((value) => ({ value, ...CLAUDE_MODES[value] }));

// A start mode the provider does not offer starts in Default, except Plan, which starts in Read only where the provider has it (Codex) (Android startModeFor).
export function startModeFor(mode: string | null, p?: Provider) {
  const offered = providerModes(p).map((m) => m.value);
  if (mode === null || offered.includes(mode)) return mode;
  return mode === 'plan' && offered.includes('readOnly') ? 'readOnly' : 'default';
}

// The "Start as" choices of the new chat sheet (Android START_MODES): no mode keeps the chat's default; the others are set once the chat opens, and Build puts /build and the request in the composer.
export type StartMode = { label: string; mode: string | null; build?: boolean };
export const START_MODES: StartMode[] = [
  { label: 'Auto', mode: null },
  { label: 'Plan first', mode: 'plan' },
  { label: 'Build', mode: null, build: true },
];

// What the new chat gets: Build puts /build and the request in the composer and sends nothing, the others send it as the first message (Android startTexts).
export const startTexts = (m: StartMode, text?: string | null) =>
  m.build ? { draft: `/${BUILD_COMMAND.name} ${text ?? ''}`, first: null } : { draft: null, first: text ?? null };

// A model's id or display name as a chip shows it: "claude-opus-4-8" is "Opus 4.8" and a "(1M context)" suffix is dropped (Android shortModel).
export const shortModel = (name: string) =>
  name
    .replace(/\s*\(.*\)$/, '')
    .replace(/^claude-([a-z]+)-(\d+)-(\d+).*$/, (_, n: string, a, b) => `${n[0].toUpperCase()}${n.slice(1)} ${a}.${b}`);

const SUPERVISED: ModeOption = { value: 'supervised', label: 'Supervised', detail: 'Auto, and review each turn' };

// The mode list the pick menus show: Supervised (auto with review each turn) follows Auto. Shift+Tab, the palette and new chats use providerModes.
export function menuModes(p: Provider | undefined, mode: string, review: boolean) {
  const modes = providerModes(p);
  const at = modes.findIndex((m) => m.value === 'auto') + 1;
  const supervised = mode === 'auto' && review;
  const name = modes.find((m) => m.value === mode)?.label ?? mode;
  return {
    list: [...modes.slice(0, at), SUPERVISED, ...modes.slice(at)],
    checked: supervised ? SUPERVISED.value : mode,
    label: supervised ? SUPERVISED.label : review ? `${name} · Review` : name,
  };
}

// The composer settings chip: "Opus 5.5 · Medium · Auto"; the effort only when set and the provider offers it (Android settingsLabel).
export function settingsLabel(
  model: string,
  effort: Effort | null | undefined,
  canEffort: boolean,
  p: Provider | undefined,
  mode: string,
  review: boolean,
) {
  return `${shortModel(model)}${effort && canEffort ? ` · ${EFFORT_LABEL[effort]}` : ''} · ${menuModes(p, mode, review).label}`;
}

// What picking a row of the menu sends: a permission mode and a review switch, each null when it already holds.
export function modeSteps(mode: string, review: boolean, picked: string) {
  if (picked === menuModes(undefined, mode, review).checked) return { mode: null, review: null };
  if (picked === SUPERVISED.value) return { mode: mode === 'auto' ? null : 'auto', review: review ? null : true };
  return { mode: picked === mode ? null : picked, review: review ? false : null };
}

// The model menu shows the newest version of each family ("Opus 5.5", not "Opus 4.6"), names without a version, and the current model.
export function newestModels<T extends { value: string; displayName: string }>(
  models: T[],
  current?: string | null,
): T[] {
  const parse = (m: T) => /^(\D+?)\s+(\d+(?:\.\d+)*)\b/.exec(m.displayName);
  const num = (v: string) => v.split('.').map(Number);
  const newer = (a: string, b: string) => {
    const [x, y] = [num(a), num(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i++)
      if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
    return false;
  };
  const top = new Map<string, string>();
  for (const m of models) {
    const p = parse(m);
    if (!p) continue;
    const best = top.get(p[1]);
    if (best === undefined || newer(p[2], best)) top.set(p[1], p[2]);
  }
  return models.filter((m) => {
    const p = parse(m);
    return !p || m.value === current || num(p[2]).join('.') === num(top.get(p[1]) ?? '').join('.');
  });
}

// The list row of the chat's model: the chat reports a full id ("claude-opus-5-5") where the list has its alias ("opus", "Opus 5.5").
export function modelRow(shown: { value: string; displayName: string }[], model?: string | null): string | null {
  if (!model) return null;
  const name = shortModel(model);
  return (shown.find((m) => m.value === model) ?? shown.find((m) => shortModel(m.displayName) === name))?.value ?? null;
}

// The model row the new chat sheet checks: the picked or last model when shown, else the first shown, which the chat gets when none is sent.
export function checkedModel(shown: { value: string }[], model?: string | null): string | null {
  return shown.find((m) => m.value === model)?.value ?? shown[0]?.value ?? null;
}
