import { afterAll, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A fake launchctl on PATH: `print` answers like launchd for a job loaded from $FAKE_PROGRAM, or fails when it is empty.
const dir = mkdtempSync(join(tmpdir(), 'barjob-'));
writeFileSync(
  join(dir, 'launchctl'),
  `#!/bin/sh
[ "$1" = print ] || exit 64
[ -n "$FAKE_PROGRAM" ] || { echo "Could not find service" >&2; exit 113; }
printf '%s = {\\n\\tactive count = 1\\n\\tpath = /x/no.pradhan.agentview.bar.plist\\n\\tprogram = %s\\n\\tpid = 42\\n}\\n' "$2" "$FAKE_PROGRAM"
`,
);
chmodSync(join(dir, 'launchctl'), 0o755);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const script = join(import.meta.dir, 'barJob.sh');
const plist = (name: string, keepAlive: string) => {
  const file = join(dir, name);
  writeFileSync(file, `<key>KeepAlive</key>${keepAlive}\n`);
  return file;
};
const now = plist('now.plist', '<dict><key>SuccessfulExit</key><false/></dict>');
const state = (loaded: string, wanted: string, file = now) => {
  const run = Bun.spawnSync(['sh', '-c', `. "${script}"; bar_job_state gui/501/job "$1" "$2"`, 'sh', wanted, file], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_PROGRAM: loaded },
  });
  return run.stdout.toString().trim();
};

test('a job loaded from a moved or other clone, or under the old bundle name, is stale', () => {
  expect(state('/old/dist/Mekk.app/Contents/MacOS/AgentView', '/new/dist/Mekk.app/Contents/MacOS/AgentView')).toBe(
    'stale',
  );
  expect(state('/x/dist/AgentView.app/Contents/MacOS/AgentView', '/x/dist/Mekk.app/Contents/MacOS/AgentView')).toBe(
    'stale',
  );
});

test('a job that starts Mekk again after Quit is stale', () => {
  const bin = '/x/dist/Mekk.app/Contents/MacOS/AgentView';
  expect(state(bin, bin)).toBe('loaded');
  expect(state(bin, bin, plist('before.plist', '<true/>'))).toBe('stale');
  expect(state('', bin)).toBe('missing');
});

test('loading the job waits for the old copy to stop, then deletes the old bundle', () => {
  const bin = mkdtempSync(join(dir, 'load-'));
  const old = join(bin, 'AgentView.app');
  mkdirSync(old);
  // launchd still lists the job once after bootout, and refuses the first bootstrap.
  writeFileSync(
    join(bin, 'launchctl'),
    `#!/bin/sh
echo "$@" >> "${bin}/calls"
n=$(grep -c "^$1" "${bin}/calls")
case $1 in print) [ $n = 1 ] ;; bootstrap) [ $n = 2 ] ;; esac
`,
  );
  chmodSync(join(bin, 'launchctl'), 0o755);
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\n');
  chmodSync(join(bin, 'sleep'), 0o755);
  const run = Bun.spawnSync(['sh', '-c', `. "${script}"; bar_job_load gui/501/job /x/job.plist "$1"`, 'sh', old], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
  expect(run.exitCode).toBe(0);
  expect(readFileSync(join(bin, 'calls'), 'utf8').trim().split('\n')).toEqual([
    'bootout gui/501/job',
    'print gui/501/job',
    'print gui/501/job',
    'bootstrap gui/501 /x/job.plist',
    'bootstrap gui/501 /x/job.plist',
  ]);
  expect(existsSync(old)).toBe(false);
});
