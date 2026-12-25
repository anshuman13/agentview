import path from 'node:path';
import type { NewChatInfo, StartHow } from '../../../../shared/protocol.js';
import { jsonFile } from '../../../../shared/node/json.js';
import { OUTPUT_STYLES, outputStyleValue } from '../../../../shared/chat/chatMenu.js';
import { EFFORT_LEVELS } from '../../../../shared/protocol.js';
import { providerModes, startModeFor } from '../../../../shared/workspace/providers.js';
import { resolveRoute } from '../../agent/registry.js';
import { STATE_DIR } from '../../config.js';
import type { AgentSession } from '../../session/session.js';
import { loadSettings } from '../../settings.js';
import { treeInfo, treeRepo } from '../../workspace/chatTree.js';
import { live } from '../state.js';

// How a new chat works, and what was chosen for the last one in each folder.
const store = jsonFile<Record<string, StartHow>>(path.join(STATE_DIR, 'start-how.json'), {});

const PLACES = ['project', 'copy'];
const STARTS = ['now', 'plan', 'build'];

// Only what this server knows, so a wrong value of a client starts nothing odd.
export function knownHow(asked: StartHow): StartHow {
  const known: { [K in keyof StartHow]: boolean } = {
    place: PLACES.includes(asked.place ?? ''),
    start: STARTS.includes(asked.start ?? ''),
    mode:
      providerModes().some((m) => m.value === asked.mode) || providerModes('codex').some((m) => m.value === asked.mode),
    review: typeof asked.review === 'boolean',
    style: OUTPUT_STYLES.some((l) => outputStyleValue(l) === asked.style),
    model: typeof asked.model === 'string' && asked.model.trim() !== '',
    effort: (EFFORT_LEVELS as readonly string[]).includes(asked.effort ?? ''),
  };
  return Object.fromEntries(Object.entries(asked).filter(([k]) => known[k as keyof StartHow]));
}

const lastHow = async (cwd: string): Promise<StartHow> => (await store.read())[path.resolve(cwd)] ?? {};

// What was left out is as in the last chat in the folder.
export const howIn = async (cwd: string, asked: StartHow) => ({ ...(await lastHow(cwd)), ...knownHow(asked) });

export const keepHow = (cwd: string, how: StartHow) => store.update((all) => ({ ...all, [path.resolve(cwd)]: how }));

export async function newChatInfo(cwd: string): Promise<NewChatInfo> {
  const { provider, runtime } = resolveRoute(undefined, loadSettings().defaultProvider);
  const chats = [...live.values()].map((l) => l.chat.state.session);
  const like = chats.find((s) => s.provider === provider && s.runtime === runtime && s.models.length);
  const { model, ...how } = await lastHow(cwd);
  // One the provider no longer lists is not offered again.
  const listed = model && (!like || like.models.some((m) => m.value === model));
  const branch = (await treeInfo(cwd, true))?.branch;
  return {
    provider,
    ...(branch && { branch }),
    copies: Boolean(await treeRepo(cwd)),
    how: { ...how, ...(listed && { model }) },
    ...(like && { models: like.models, capabilities: like.capabilities }),
  };
}

// Before its agent starts, so it starts in them.
export function setHow(chat: AgentSession, how: StartHow) {
  const { session } = chat.state;
  if (how.effort && chat.driver.capabilities.effort !== false) session.effort = how.effort as typeof session.effort;
  if (how.style && chat.driver.setOutputStyle) {
    session.outputStyle = how.style;
    chat.mode.writes(how.style);
  }
  if (how.review !== undefined) session.review = how.review;
  for (const asked of [how.mode, how.start === 'plan' ? 'plan' : undefined]) {
    const mode = asked && startModeFor(asked, chat.driver.provider);
    if (!mode) continue;
    chat.setSession({ permissionMode: mode });
    chat.mode.choose(mode);
  }
}

export const howText = (text: string, how: StartHow | undefined) =>
  how?.start === 'build' && !/^\/build\b/.test(text) ? `/build ${text}` : text;
