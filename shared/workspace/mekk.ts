// The state folder's name, in the home folder and in each project, and the one it had before. Stored paths keep the old
// name for good, so code that reads one goes through here or through server/src/workspace/mekk.ts.
export const MEKK_DIR = '.mekk';
export const OLD_DIR = '.agentview';

// An Ask Claude chat from before the move, under the folder's present name.
export const askCwd = (cwd: string) => cwd.replace(/\/\.agentview(\/codex-(?:work|personal))$/, `/${MEKK_DIR}$1`);
