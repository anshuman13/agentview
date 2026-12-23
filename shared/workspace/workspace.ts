import { inside } from '../util.js';
import { askCwd } from './mekk.js';

// The folder whose chats use the personal profile and account; empty means every folder is work. Set at startup from
// ~/.agentview/settings.json (server) or /api/settings (web).
export const WORKSPACE = { personalRoot: '' };

// Ask Claude chats run in their own folder per profile, under the home folder; the personal one counts as personal.
export const ASK_DIRS = { work: '.agentview/codex-work', personal: '.agentview/codex-personal' } as const;

export const profileOfPath = (cwd: string, root = WORKSPACE.personalRoot): 'personal' | 'work' =>
  askCwd(cwd).endsWith(`/${ASK_DIRS.personal}`) || (root && inside(cwd, root)) ? 'personal' : 'work';
