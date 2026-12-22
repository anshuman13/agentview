import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../testing.js';
import { STATE_DIR } from '../../config.js';
import { claudeLogins } from './signIn.js';
import { whoIs } from './who.js';

// Answers as `claude auth status --json`: the main login is found only without CLAUDE_CONFIG_DIR, and signed out exits 1.
const CLI = `#!/bin/sh
case "\${CLAUDE_CONFIG_DIR-unset}" in
  unset) echo '{"loggedIn":true,"email":"sam@example.com","orgId":"org-1","orgName":"Sam"}' ;;
  */alt) echo '{"loggedIn":true,"email":"sam@work.example","orgId":"org-2","orgName":"Example Ltd"}' ;;
  *) echo '{"loggedIn":false,"authMethod":"none"}'; exit 1 ;;
esac
`;
const bin = path.join(os.tmpdir(), `agentview-who-${process.pid}`);

beforeEach(() => {
  rmSync(path.join(STATE_DIR, 'claude-signin.json'), { force: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'claude'), CLI);
  chmodSync(path.join(bin, 'claude'), 0o755);
  stubEnv('PATH', `${bin}:${process.env.PATH}`);
  stubEnv('CLAUDE_CONFIG_DIR', path.join(os.homedir(), '.claude'));
});
afterEach(unstubAllEnvs);

it('reads the main account without CLAUDE_CONFIG_DIR and the others in their own folder', async () => {
  expect(await whoIs('main')).toEqual({ signedIn: true, email: 'sam@example.com', orgId: 'org-1', org: 'Sam' });
  expect(await whoIs('alt')).toMatchObject({ signedIn: true, email: 'sam@work.example' });
  expect(await whoIs('alt2')).toMatchObject({ signedIn: false });
});

it('says nothing when the CLI gives no answer', async () => {
  writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\necho broken; exit 2\n');
  expect(await whoIs('main')).toBeNull();
});

it('takes the state from the CLI and signs the main account in without CLAUDE_CONFIG_DIR', async () => {
  const [main, alt, alt2] = await claudeLogins();
  expect([main.state, alt.state, alt2.state]).toEqual(['in', 'in', 'none']);
  expect(main.run?.env).toEqual({ CLAUDE_CONFIG_DIR: undefined });
  expect(alt.run?.env?.CLAUDE_CONFIG_DIR).toEndWith('/alt');
});
