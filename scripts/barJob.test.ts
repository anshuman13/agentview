import { afterAll, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
const state = (loaded: string, wanted: string) => {
  const run = Bun.spawnSync(['sh', '-c', `. "${script}"; bar_job_state gui/501/job "$1"`, 'sh', wanted], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_PROGRAM: loaded },
  });
  return run.stdout.toString().trim();
};

test('a job that is not loaded is missing', () => {
  expect(state('', '/new/dist/AgentView.app/Contents/MacOS/AgentView')).toBe('missing');
});

test('a job loaded from this folder is loaded', () => {
  const bin = '/new/My Repo/dist/AgentView.app/Contents/MacOS/AgentView';
  expect(state(bin, bin)).toBe('loaded');
});

test('a job loaded from a moved or other clone is stale', () => {
  expect(
    state('/old/dist/AgentView.app/Contents/MacOS/AgentView', '/new/dist/AgentView.app/Contents/MacOS/AgentView'),
  ).toBe('stale');
});
