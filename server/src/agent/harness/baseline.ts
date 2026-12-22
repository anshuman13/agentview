import { Socket } from 'node:net';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { mock, spyOn } from 'bun:test';
import { STATE_DIR, PORT } from '../../config.js';

const cwd = process.cwd();
const home = homedir();
assert.equal(cwd, path.join(home, 'repo'));
assert.equal(STATE_DIR, path.join(home, 'state'));
assert.equal(PORT, 0);
const phase = Bun.argv[2];
const denied: string[] = [];
function deny(source: string): never {
  denied.push(source);
  throw new Error(`Unexpected ${source}`);
}
Object.assign(globalThis, {
  fetch: () => deny('fetch'),
  WebSocket: class {
    constructor() {
      deny('WebSocket');
    }
  },
});
Object.assign(Bun, { connect: () => deny('Bun.connect') });
Object.assign(Socket.prototype, { connect: () => deny('socket') });
const sdk = await import('@anthropic-ai/claude-agent-sdk');
mock.module('@anthropic-ai/claude-agent-sdk', () => ({ ...sdk, query: () => deny('SDK query') }));
const { provider, providerOf, providerOptions, rememberProvider, strategyOf, resolveRoute, transcriptPath } =
  await import('../registry.js');
const { loadSettings, saveSettings } = await import('../../settings.js');
const { loadOpenRouter, openRouterEnv, saveOpenRouter } = await import('../claude/openrouter.js');
const { noteThread } = await import('../codex/threads.js');
const { AgentSession } = await import('../../session/session.js');
const { createChat, closeChat } = await import('../../host/chats.js');
// Stop at the driver boundary, before any inference.
spyOn(AgentSession.prototype, 'start').mockImplementation(() => undefined);
const ids = {
  claude: '11111111-1111-4111-8111-111111111111',
  openrouter: '22222222-2222-4222-8222-222222222222',
  codex: '33333333-3333-7333-8333-333333333333',
};
const enabled = async () =>
  (await providerOptions())
    .filter((o) => o.enabled)
    .map((o) => o.id)
    .sort();
const routes = ['claude', 'openrouter', 'codex'] as const;
assert.deepEqual(provider('claude').accounts(), ['main']);
assert.deepEqual(provider('openrouter').accounts(), []);
if (phase === 'seed') {
  assert.deepEqual(await enabled(), ['claude']);
  await saveSettings({ ...loadSettings(), defaultProvider: 'codex' });
  await assert.rejects(createChat(cwd), /Codex is not signed in/);
  await assert.rejects(createChat(cwd, undefined, '', false, 'codex'), /Codex is not signed in/);
  await assert.rejects(createChat(cwd, undefined, '', false, 'openrouter'), /unavailable/);
  Bun.env.ANTHROPIC_API_KEY = 'fixture';
  await assert.rejects(createChat(cwd, undefined, '', false, 'claude'), /Conflicting Claude/);
  delete Bun.env.ANTHROPIC_API_KEY;
  await assert.rejects(createChat(cwd, undefined, '', false, 'claude'), /login unavailable/);
  writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: {} }));
  writeFileSync('signed-in', '');
  const key = 'synthetic-router-key';
  await saveOpenRouter({ key });
  assert.deepEqual(await enabled(), ['claude']);
  await saveOpenRouter({ models: { sonnet: 'fixture/model' } });
  const settings = loadOpenRouter();
  assert.ok(settings);
  const env = openRouterEnv(settings);
  assert.equal(env.ANTHROPIC_AUTH_TOKEN, key);
  assert.equal(env.ANTHROPIC_API_KEY, '');
  assert.equal(env.ANTHROPIC_BASE_URL, 'https://openrouter.ai/api');
  assert.equal(env.ANTHROPIC_MODEL, 'fixture/model');
  writeFileSync(
    path.join(STATE_DIR, 'chat-providers.json'),
    JSON.stringify({
      [ids.openrouter]: 'openrouter',
      [ids.codex]: 'codex',
      invalid: { provider: 'claude', runtime: 'openrouter-native' },
      missing: 'openrouter',
    }),
  );
  rememberProvider('native', 'openrouter');
  rememberProvider('legacy-copy', 'openrouter', 'claude-sdk');
  for (const route of routes) {
    const id = ids[route];

    if (route === 'codex') {
      await noteThread(id, { cwd, path: path.join(home, 'rollout.jsonl') });
    } else {
      const dir = path.join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
      mkdirSync(dir, { recursive: true });
      const entry = {
        type: 'user',
        uuid: crypto.randomUUID(),
        parentUuid: null,
        sessionId: id,
        cwd,
        timestamp: new Date().toISOString(),
        message: { role: 'user', content: `${route} history` },
      };
      writeFileSync(path.join(dir, `${id}.jsonl`), `${JSON.stringify(entry)}\n`);
    }
  }
} else {
  assert.equal(phase, 'reopen');
  assert.deepEqual(await enabled(), ['claude', 'codex']);
  Bun.env.OPENAI_API_KEY = 'fixture';
  await assert.rejects(createChat(cwd), /Conflicting Codex/);
  delete Bun.env.OPENAI_API_KEY;
  const fresh = await createChat(cwd);
  assert.equal(fresh.driver.provider, 'codex');
  closeChat(fresh);
  await assert.rejects(createChat(cwd, undefined, '', false, 'openrouter'), /unavailable/);
  await assert.rejects(createChat(cwd, 'native'), /journal/);
  await assert.rejects(createChat(cwd, 'missing'), /legacy/);
  await assert.rejects(createChat(cwd, 'invalid'), /runtime/);
  await assert.rejects(createChat(cwd, ids.openrouter, '', true, 'claude'), /Conflicting/);
  assert.throws(() => resolveRoute(ids.openrouter, undefined, 'openrouter-native'), /Conflicting/);
  assert.throws(() => rememberProvider('legacy-copy', 'openrouter'), /Conflicting/);
  assert.equal(providerOf('legacy-copy'), 'openrouter');
  for (const route of routes) {
    const id = ids[route];
    assert.equal(providerOf(id), route);
    assert.equal(
      transcriptPath(id),
      route === 'codex'
        ? path.join(home, 'rollout.jsonl')
        : path.join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`),
    );
    const events = await strategyOf(id).transcripts.read(id);
    assert.ok(
      events?.some((e) => 'text' in e && e.text === `${route} history`),
      `${route} history`,
    );
    const chat = await createChat(cwd, id);
    assert.equal(chat.driver.provider, route);
    assert.ok(
      chat.state.events.some((e) => 'text' in e && e.text === `${route} history`),
      `${route} host history`,
    );
    assert.equal(chat.state.session.runtime, route === 'codex' ? 'codex-app-server' : 'claude-sdk');
    if (route === 'openrouter') {
      await assert.rejects(chat.driver.setModel('sonnet'), /change provider/);
      const fork = await createChat(cwd, id, '', true);
      assert.equal(fork.state.session.runtime, 'claude-sdk');
      assert.equal(fork.driver.provider, 'openrouter');
      closeChat(fork);
    }
    closeChat(chat);
  }
  await noteThread(ids.claude, { cwd, path: path.join(home, 'ambiguous.jsonl') });
  await assert.rejects(createChat(cwd, ids.claude), /Ambiguous/);
}
assert.deepEqual(denied, []);
process.stdout.write(phase);
process.exit(0);
