import { afterAll } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.join(os.tmpdir(), `agentview-test-env-${process.pid}`);
process.env.AGENTVIEW_LIMITS_DIR = dir;
process.env.AGENTVIEW_ALT_CLAUDE = path.join(dir, 'alt');
process.env.AGENTVIEW_ALT2_CLAUDE = path.join(dir, 'alt2');
process.env.AGENTVIEW_FINDINGS_DIR = dir;
process.env.AGENTVIEW_FEATURE_USE = path.join(dir, 'feature-use.json');
process.env.AGENTVIEW_SETTINGS = path.join(dir, 'settings.json');
mkdirSync(dir, { recursive: true });
// Tests never touch the real home folder; git still finds the user's identity.
process.env.GIT_CONFIG_GLOBAL ??= path.join(os.homedir(), '.gitconfig');
const home = path.join(dir, 'home');
process.env.HOME = home;
mkdirSync(home, { recursive: true });
// Bun reads HOME once at startup; tests that point HOME elsewhere still move it.
os.homedir = () => process.env.HOME ?? home;
writeFileSync(process.env.AGENTVIEW_SETTINGS, JSON.stringify({ personalRoot: '~/workspace_personal' }));
// A git hook sets these for the repo being pushed. Bun.spawn passes the starting environment to git whatever
// process.env says, so the code under test would act on that repo: refuse to run instead.
const gitVars = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE'].filter((key) => process.env[key]);
if (gitVars.length) throw new Error(`Unset ${gitVars.join(', ')} before running tests: git would act on that repo`);
// No test reaches the live hub.
process.env.ASSISTANT_HUB = 'http://127.0.0.1:1';
// A chat shell started by the live server, or a hub job, carries these: the hub database folder, live ports and URLs,
// the ntfy topic, ~/.codex, the chat's roots and host socket. Tests start from the defaults under the temp HOME.
process.env.ASSISTANT_DIR = path.join(dir, 'assistant');
for (const key of [
  'PORT',
  'AGENTVIEW_PORT',
  'AGENTVIEW_URL',
  'ASSISTANT_PORT',
  'ASSISTANT_PUBLIC',
  'AGENTVIEW_NTFY',
  'AGENTVIEW_ROOTS',
  'CODEX_HOME',
  'PROJECT_DIR',
  'AGENTVIEW_CHAT',
  'AGENTVIEW_HOST_SOCK',
  'AGENTVIEW_MCP',
  'AGENTVIEW_DEV_WEB',
])
  delete process.env[key];
process.env.CLAUDE_CONFIG_DIR = path.join(dir, 'claude');

afterAll(() => rmSync(dir, { recursive: true, force: true }));
