// `bun run verify`: runs only the checks that the files changed since main need, side by side, and answers in a few
// lines. `--list` says what it would run and why, `--limit <seconds>` changes when it gives up (600).
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { failingLines } from './verifyOutput.js';
import { type Check, plan } from './verifyPlan.js';

const root = path.join(import.meta.dir, '..');
const args = process.argv.slice(2);
const at = args.indexOf('--limit');
const limit = at < 0 ? 600 : Number(args[at + 1]);
if (!(limit > 0) || args.some((a, i) => a !== '--list' && i !== at && (at < 0 || i !== at + 1))) {
  console.error('Usage: bun run verify [--list] [--limit <seconds>]');
  process.exit(2);
}

function git(...cmd: string[]): string {
  const run = Bun.spawnSync(['git', ...cmd], { cwd: root });
  if (run.exitCode) throw new Error(`git ${cmd.join(' ')}: ${run.stderr}`);
  return run.stdout.toString().trim();
}
const names = (...cmd: string[]) =>
  git(...cmd, '-z')
    .split('\0')
    .filter(Boolean);

// On main itself the pushed main is the one to compare with; a branch or worktree compares with the local one.
// A build gives the commit its last piece ended at. The checks don't get it: the tests of the build engine run checks too.
const { MEKK_SINCE, ...inherited } = process.env;
const onMain = git('rev-parse', '--abbrev-ref', 'HEAD') === 'main';
const main = onMain ? 'origin/main' : 'main';
const changedFrom = (commit: string) => names('diff', '--name-only', '--no-renames', commit);
// What a merge of main brought in was checked there, so a file that is the same as on main does not count.
function changedSince(commit: string): string[] {
  const refs = git('for-each-ref', '--format=%(refname)', 'refs/remotes/origin/main', 'refs/heads/main').split('\n');
  let found = changedFrom(commit);
  for (const ref of refs.filter((r) => r && !(onMain && r === 'refs/heads/main'))) {
    const own = new Set(changedFrom(git('merge-base', ref, 'HEAD')));
    found = found.filter((f) => own.has(f));
  }
  return found;
}
const untracked = names('ls-files', '--others', '--exclude-standard');
const changed = [
  ...new Set([...(MEKK_SINCE ? changedSince(MEKK_SINCE) : changedFrom(git('merge-base', main, 'HEAD'))), ...untracked]),
].sort();
const files = [...names('ls-files'), ...untracked].filter((f) => existsSync(path.join(root, f)));
const checks = plan(changed, { files, read: (f) => readFileSync(path.join(root, f), 'utf8') });

const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}...` : text);
if (!checks.length) {
  console.log(changed.length ? `Nothing to check for ${changed.join(', ')}` : `Nothing changed since ${main}`);
  process.exit(0);
}
if (args.includes('--list')) {
  for (const c of checks) {
    console.log(`${c.name}: ${c.dir === '.' ? '' : `cd ${c.dir} && `}${short(c.cmd.join(' '), 400)}`);
    console.log(`  because of ${short(c.why, 300)}`);
  }
  process.exit(0);
}

const logs = mkdtempSync(path.join(tmpdir(), 'agentview-verify-'));
const env = {
  ...inherited,
  JAVA_HOME: process.env.JAVA_HOME || '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home',
  ANDROID_HOME: process.env.ANDROID_HOME || '/opt/homebrew/share/android-commandlinetools',
};
const groups = new Set<number>();
// Each check leads its own process group, so its compilers and test workers end with it.
function stop() {
  for (const pid of groups) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // It ended by itself.
    }
  }
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
  process.on(signal, () => {
    stop();
    process.exit(130);
  });

const seconds = (since: number) => `${((performance.now() - since) / 1000).toFixed(1)}s`;
const started = performance.now();
let late = false;

async function run(check: Check): Promise<boolean> {
  const log = path.join(logs, `${check.name.replaceAll(' ', '-')}.log`);
  // One descriptor for both streams: opened twice, they write over each other.
  const file = openSync(log, 'a');
  const child = Bun.spawn(check.cmd, {
    cwd: path.join(root, check.dir),
    env,
    detached: true,
    stdin: 'ignore',
    stdout: file,
    stderr: file,
  });
  groups.add(child.pid);
  const code = await child.exited;
  closeSync(file);
  groups.delete(child.pid);
  const ok = code === 0;
  // An agent in a build only needs what failed.
  if (!ok || !MEKK_SINCE)
    console.log(`${ok ? 'ok    ' : late ? 'LIMIT ' : 'FAILED'} ${check.name} ${seconds(started)}`);
  if (!ok) {
    for (const line of failingLines(readFileSync(log, 'utf8'))) console.log(`  ${line}`);
    console.log(`  Full log: ${log}`);
  }
  return ok;
}

const timer = setTimeout(() => {
  late = true;
  stop();
}, limit * 1000);
const results = await Promise.all(checks.map(run));
clearTimeout(timer);
const failed = results.filter((ok) => !ok).length;
if (late) console.log(`Stopped at the limit of ${limit}s`);
console.log(failed ? `${failed} of ${checks.length} checks failed` : `All ${checks.length} checks pass. Logs: ${logs}`);
process.exit(failed ? 1 : 0);
