import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const run = (cmd: string[]) => new Response(Bun.spawn(cmd, { stdout: 'pipe', stderr: 'ignore' }).stdout).text();

const dirs = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => path.join(dir, d.name))
    : [];

const du = (paths: string[]) => (paths.length ? run(['du', '-sk', ...paths]) : Promise.resolve(''));

// `du -sk` lines to the n largest as "12.3 GB  path", skipping those under 0.1 GB.
export const largest = (lines: string, n: number) =>
  lines
    .split('\n')
    .map((l) => l.split('\t'))
    .filter((p) => p.length === 2 && +p[0] >= 104_858)
    .sort((a, b) => +b[0] - +a[0])
    .slice(0, n)
    .map(([kb, p]) => `${(+kb / 1_048_576).toFixed(1)} GB  ${p}`);

// Free space plus the largest home folders, caches, agent worktree folders and build folders, for the disk check job.
export async function diskReport(home = os.homedir()) {
  const repos = dirs(home)
    .filter((d) => path.basename(d).startsWith('workspace'))
    .flatMap(dirs);
  const worktrees = [
    ...repos.map((r) => path.join(r, '.claude/worktrees')),
    path.join(home, '.paseo/worktrees'),
  ].filter(existsSync);
  const tags = repos.length
    ? await run([
        'find',
        ...repos,
        '-maxdepth',
        '5',
        '-name',
        'node_modules',
        '-prune',
        '-o',
        '-name',
        'CACHEDIR.TAG',
        '-print',
      ])
    : '';
  const targets = tags
    .split('\n')
    .filter((t) => t && !t.includes('/.claude/worktrees/'))
    .map(path.dirname);
  const [df, top, caches, trees, builds] = await Promise.all([
    run(['df', '-h', home]),
    du(dirs(home)),
    du(dirs(path.join(home, 'Library/Caches'))),
    du(worktrees),
    du(targets),
  ]);
  const section = (title: string, rows: string[]) => [title, ...(rows.length ? rows : ['none'])].join('\n');
  return [
    section('Disk', [df.trim().split('\n').pop() ?? '']),
    section('Largest home folders', largest(top, 12)),
    section('Library caches', largest(caches, 8)),
    section(
      'Agent worktree folders',
      largest(trees, 10).map((r) => `${r} (${dirs(r.split('  ')[1]).length} worktrees)`),
    ),
    section('Build and virtualenv folders', largest(builds, 10)),
  ].join('\n\n');
}
