import { statSync } from 'node:fs';
import path from 'node:path';
import type { AgentRuntime, Provider, ProviderOption } from '../../../shared/protocol.js';
import { providerLabel } from '../../../shared/workspace/providers.js';
import { readJsonSync, writeJsonSync } from '../../../shared/node/json.js';
import { withoutKeys } from '../../../shared/util.js';
import { STATE_DIR } from '../config.js';
import { configured } from './openrouter/settings.js';
import { nativeStrategy, unavailable } from './openrouter/strategy.js';
import { claudeStrategy } from './claude/strategy.js';
import { NOT_SIGNED_IN, codexSignedIn } from './codex/binary.js';
import { codexStrategy } from './codex/strategy.js';
import type { ProviderStrategy } from './types.js';

const legacy = claudeStrategy({ openrouter: true });
const PROVIDERS: Record<Provider, ProviderStrategy> = {
  claude: claudeStrategy(),
  openrouter: nativeStrategy,
  codex: codexStrategy,
};

export async function providerOptions(): Promise<ProviderOption[]> {
  const codex = await codexSignedIn();
  const enabled: Record<Provider, { on: boolean; note?: string }> = {
    claude: { on: true },
    openrouter: configured() ? { on: true } : { on: false, note: unavailable },
    codex: codex ? { on: true } : { on: false, note: NOT_SIGNED_IN },
  };
  return (Object.keys(PROVIDERS) as Provider[]).map((id) => ({
    id,
    label: providerLabel(id),
    modelSet: PROVIDERS[id].modelSet,
    enabled: enabled[id].on,
    ...(enabled[id].note && { note: enabled[id].note }),
  }));
}

const defaults: Record<Provider, AgentRuntime> = {
  claude: 'claude-sdk',
  codex: 'codex-app-server',
  openrouter: 'openrouter-native',
};

export const providerIds = () => Object.keys(PROVIDERS) as Provider[];
export const isProvider = (v: unknown): v is Provider => typeof v === 'string' && Object.hasOwn(PROVIDERS, v);

export function provider(id: Provider, runtime = defaults[id]) {
  if (id === 'openrouter' && runtime === 'claude-sdk') return legacy;
  if (!isProvider(id) || defaults[id] !== runtime) throw new Error('Invalid provider runtime');
  return PROVIDERS[id];
}

type Route = { provider: Provider; runtime: AgentRuntime };
const FILE = path.join(STATE_DIR, 'chat-providers.json');
type Routes = Record<string, Provider | Route>;
let cache: { ino: number; mtime: number; data: Routes } | undefined;
function records(): Routes {
  const stat = statSync(FILE, { throwIfNoEntry: false });
  if (!stat) return {};
  if (cache && cache.ino === stat.ino && cache.mtime === stat.mtimeMs) return cache.data;
  const data = readJsonSync<Record<string, Provider | Route> | null>(FILE, null);

  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Cannot read chat routes');
  cache = { ino: stat.ino, mtime: stat.mtimeMs, data };
  return data;
}

function savedRoute(id: string): Route | undefined {
  const all = records();
  if (!Object.hasOwn(all, id)) return;
  const value = all[id];
  if (isProvider(value)) return { provider: value, runtime: value === 'openrouter' ? 'claude-sdk' : defaults[value] };
  if (!value || typeof value !== 'object' || !isProvider(value.provider) || !value.runtime)
    throw new Error('Invalid saved chat route');
  provider(value.provider, value.runtime);
  return value;
}

export function providerOf(id?: string): Provider {
  return (id && savedRoute(id)?.provider) || 'claude';
}

export function resolveRoute(id?: string, choice?: Provider, inherited?: AgentRuntime): Route {
  const saved = id ? savedRoute(id) : undefined;
  const p = saved?.provider ?? (id ? 'claude' : (choice ?? 'claude'));
  const runtime = saved?.runtime ?? inherited ?? defaults[p];
  if ((choice !== undefined && choice !== p) || (inherited !== undefined && inherited !== runtime))
    throw new Error('Conflicting chat route');
  provider(p, runtime);
  if (id) checkTranscripts(id, p, runtime);
  return { provider: p, runtime };
}

function checkTranscripts(id: string, p: Provider, runtime: AgentRuntime) {
  const sdk = PROVIDERS.claude.transcripts.path(id);
  const codex = PROVIDERS.codex.transcripts.path(id);
  const native = PROVIDERS.openrouter.transcripts.path(id);
  if (
    (sdk && runtime !== 'claude-sdk') ||
    (codex && runtime !== 'codex-app-server') ||
    (native && runtime !== 'openrouter-native')
  )
    throw new Error('Ambiguous chat transcripts');
  if (runtime === 'openrouter-native' && !native) throw new Error('Cannot recover OpenRouter chat without its journal');
  if (p === 'openrouter' && runtime === 'claude-sdk' && !sdk) throw new Error('Missing legacy OpenRouter transcript');
}

export function rememberProvider(id: string, p: Provider, runtime = defaults[p]) {
  provider(p, runtime);
  const saved = savedRoute(id);
  if (saved && (saved.provider !== p || saved.runtime !== runtime)) throw new Error('Conflicting chat route');
  const all = records();
  if (saved && typeof all[id] === 'object') return;
  writeJsonSync(FILE, { ...all, [id]: { provider: p, runtime } });
}

export function forgetProviders(ids: string[]) {
  const all = records();
  const left = withoutKeys(all, ids);
  if (left !== all) writeJsonSync(FILE, left);
}

export function strategyOf(id: string) {
  const route = resolveRoute(id);
  return provider(route.provider, route.runtime);
}

export const transcriptPath = (id: string) => strategyOf(id).transcripts.path(id);
