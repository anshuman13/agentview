import { test } from 'bun:test';
import { realpathSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

test('provider routes and history survive a fresh process and a changed default', () => {
  const home = mkdtempSync(path.join(realpathSync(tmpdir()), 'provider-test-'));
  try {
    const cwd = path.join(home, 'repo');
    mkdirSync(cwd);
    const codex = path.join(home, 'codex');
    writeFileSync(
      codex,
      `#!${process.execPath}
if (Bun.argv.slice(2).join(' ') === 'login status') process.exit((await Bun.file('signed-in').exists()) ? 0 : 1);
if (Bun.argv[2] !== 'app-server') process.exit(2);
for await (const line of console) {
 const {id,method,params}=JSON.parse(line);
 if(id == null) continue;
 const item={type:'agentMessage',id:'reply',text:'codex history'};
 const thread={id:params?.threadId,updatedAt:1,turns:[{id:'turn',items:[item]}]};
 if(method !== 'initialize' && method !== 'thread/read') process.exit(3);
 console.log(JSON.stringify({id,result:method==='initialize'?{}:{thread}}));
}
`,
      { mode: 0o700 },
    );
    const env = {
      HOME: home,
      PATH: home,
      TMPDIR: home,
      AGENTVIEW_CODEX: codex,
      AGENTVIEW_LIMITS_DIR: path.join(home, 'state'),
      ASSISTANT_HUB: 'http://127.0.0.1:1',
      PORT: '0',
    };
    const git = Bun.spawnSync(['/usr/bin/git', 'init', '-q'], { cwd, env, timeout: 5000 });
    assert.equal(git.exitCode, 0, git.stderr.toString());
    for (const phase of ['seed', 'reopen']) {
      const run = Bun.spawnSync([process.execPath, '--no-env-file', path.join(import.meta.dir, 'baseline.ts'), phase], {
        cwd,
        env,
        timeout: 10000,
      });
      assert.equal(run.exitCode, 0, run.stderr.toString());
      assert.equal(run.stdout.toString().trim(), phase);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 30000);

test('native OpenRouter turns, denial and restart run without vendor CLIs or SDK queries', () => {
  const home = mkdtempSync(path.join(realpathSync(tmpdir()), 'native-test-'));
  try {
    const cwd = path.join(home, 'repo');
    mkdirSync(cwd);
    const env = {
      HOME: home,
      PATH: home,
      TMPDIR: home,
      AGENTVIEW_LIMITS_DIR: path.join(home, 'state'),
      ASSISTANT_HUB: 'http://127.0.0.1:1',
      PORT: '0',
    };
    for (const phase of ['turn', 'restart']) {
      const run = Bun.spawnSync([process.execPath, '--no-env-file', path.join(import.meta.dir, 'native.ts'), phase], {
        cwd,
        env,
        timeout: 20000,
      });
      assert.equal(run.exitCode, 0, run.stderr.toString());
      assert.equal(run.stdout.toString().trim(), phase);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 60000);
