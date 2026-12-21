import { Socket } from 'node:net';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { mock } from 'bun:test';
import { STATE_DIR } from '../../config.js';

const cwd = process.cwd();
const home = homedir();
assert.equal(STATE_DIR, path.join(home, 'state'));
assert.equal(Bun.which('claude'), null);
assert.equal(Bun.which('codex'), null);
const phase = Bun.argv[2];
const key = 'native-sentinel-key';
const selection = { id: 'sample/tools:free', billing: 'free' };
const denied: string[] = [];
function deny(source: string): never {
  denied.push(source);
  throw new Error(`Unexpected ${source}`);
}
const requests: { model: string; messages: { role: string; content?: string; tool_call_id?: string }[] }[] = [];
const frame = (delta: unknown, finish: string) =>
  `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`;
const replies = [
  frame(
    {
      tool_calls: [
        { index: 0, id: 'read-1', function: { name: 'Read', arguments: '{"file_path":"app.txt"}' } },
        {
          index: 1,
          id: 'edit-1',
          function: { name: 'Edit', arguments: '{"file_path":"app.txt","old_string":"one","new_string":"two"}' },
        },
      ],
    },
    'tool_calls',
  ),
  frame({ content: 'edit was denied' }, 'stop'),
  frame({ content: phase === 'turn' ? 'follow-up done' : 'after restart' }, 'stop'),
];
Object.assign(globalThis, {
  fetch: async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (url === 'https://openrouter.ai/api/v1/models')
      return Response.json({
        data: [{ id: selection.id, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }],
      });
    if (url !== 'https://openrouter.ai/api/v1/chat/completions') return deny(`fetch ${String(url)}`);
    assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${key}`);
    requests.push(JSON.parse(String(init?.body)));
    const reply = replies.shift();
    return reply ? new Response(reply) : deny('unscripted request');
  },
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
const { createChat, closeChat } = await import('../../host/chats.js');
const { nativeSettings } = await import('../openrouter/settings.js');
const { transcripts } = await import('../openrouter/journal.js');
const idFile = path.join(home, 'native-id');

async function idle(chat: Awaited<ReturnType<typeof createChat>>, results: number) {
  for (let i = 0; i < 500; i++) {
    const pending = chat.state.pending[0];
    if (pending) chat.answerPermission(pending.id, false);
    const done = chat.state.events.filter((e) => e.kind === 'result').length >= results;
    if (done && !chat.state.session.running) return;
    await Bun.sleep(10);
  }
  throw new Error('turn did not finish');
}
if (phase === 'turn') {
  writeFileSync(path.join(cwd, 'app.txt'), 'one\n');
  await nativeSettings.save({ key, selection });
  const chat = await createChat(cwd, undefined, '', false, 'openrouter');
  assert.equal(chat.state.session.runtime, 'openrouter-native');
  chat.setPermissionMode('default');
  chat.sendPrompt('read then edit app.txt');
  await idle(chat, 1);
  chat.sendPrompt('follow up');
  await idle(chat, 2);
  const id = chat.state.session.sessionId ?? '';
  const events = chat.state.events;
  assert.deepEqual(
    events.filter((e) => e.kind === 'tool_use').map((e) => 'id' in e && e.id),
    ['read-1', 'edit-1'],
  );
  assert.deepEqual(
    events.flatMap((e) => (e.kind === 'tool_result' ? [[e.toolUseId, e.isError]] : [])),
    [
      ['read-1', false],
      ['edit-1', true],
    ],
  );
  assert.deepEqual(
    events.filter((e) => e.kind === 'result').map((e) => 'text' in e && e.text),
    ['edit was denied', 'follow-up done'],
  );
  assert.equal(readFileSync(path.join(cwd, 'app.txt'), 'utf8'), 'one\n');
  assert.deepEqual(
    requests.map((r) => r.model),
    Array(3).fill(selection.id),
  );
  assert.deepEqual(
    requests[1].messages.filter((m) => m.role === 'tool').map((m) => m.tool_call_id),
    ['read-1', 'edit-1'],
  );
  writeFileSync(idFile, id);
  closeChat(chat);
} else {
  assert.equal(phase, 'restart');
  replies.splice(0, 2);
  const id = readFileSync(idFile, 'utf8');
  const before = await transcripts.read(id);
  const chat = await createChat(cwd, id);
  assert.equal(chat.state.session.runtime, 'openrouter-native');
  assert.deepEqual(
    chat.state.events.map((e) => e.id),
    before?.map((e) => e.id),
  );
  chat.start();
  chat.sendPrompt('after restart');
  await idle(chat, 3);
  assert.deepEqual(
    requests[0].messages.filter((m) => m.role === 'user').map((m) => m.content),
    ['read then edit app.txt', 'follow up', 'after restart'],
  );
  closeChat(chat);
}
for (const file of new Bun.Glob('**/*').scanSync({ cwd: home, dot: true }))
  if (!file.includes('openrouter-private/') && !/^(\.git|Library)\//.test(file))
    assert.ok(!readFileSync(path.join(home, file), 'utf8').includes(key), file);
assert.deepEqual(denied, []);
process.stdout.write(phase);
process.exit(0);
