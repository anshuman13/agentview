import { spawnSync } from 'node:child_process';
import { send, type Routes } from './http.js';

const git = (...args: string[]) =>
  spawnSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8' }).stdout?.trim();

// The code this process runs: read at its start, since a pull changes the folder but not what runs.
export const running = {
  commit: git('rev-parse', '--short', 'HEAD') || 'unknown',
  committedAt: git('log', '-1', '--format=%cI') || null,
  startedAt: new Date().toISOString(),
};

export const versionRoutes: Routes = {
  'GET /version': ({ res }) => send(res, 200, running),
};
