import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BLOCKED } from '../../../../shared/build/build.js';
import { waitFor } from '../../../../testing.js';
import { Runs } from '../../session/build/runs.js';
import { AgentSession } from '../../session/session.js';
import type { AgentHost, TaskLink } from '../types.js';
import { nativeDriver } from './driver.js';
import { nativeSettings } from './settings.js';
import { routerTools } from './tools.js';
import type { Message } from './turn.js';

const key = 'fake-openrouter-sentinel';
const spec = '.mekk/specs/demo.md';
const tooled = { id: 'sample/build:free', billing: 'free' };
const data = [
  { id: tooled.id, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] },
  { id: 'sample/plain:free', pricing: { prompt: '0', completion: '0' }, supported_parameters: [] },
];
const replies: Response[] = [];
const requests: { messages: Message[]; tools?: unknown }[] = [];
let root: string;
let api: ReturnType<typeof spyOn>;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const file = (name: string) => readFileSync(join(root, name), 'utf8');

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'native-build-'));
  mkdirSync(join(root, '.mekk/specs'), { recursive: true });
  mkdirSync(join(root, 'hooks'));
  writeFileSync(join(root, 'hooks/pre-commit'), `#!/bin/sh\ntouch ${root}/hooked\n`, { mode: 0o755 });
  writeFileSync(join(root, 'app.txt'), 'one\ntwo\n');
  writeFileSync(join(root, spec), 'Goal: demo\n\n## Tasks\n\n- [ ] First change\n- [ ] Second change\n');
  writeFileSync(join(root, '.gitignore'), '.mekk/\nhooks/\n');
  git('init', '-q');
  git('config', 'user.email', 'build@example.invalid');
  git('config', 'user.name', 'Build');
  git('config', 'core.hooksPath', 'hooks');
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'Start');
  api = spyOn(globalThis, 'fetch').mockImplementation(
    Object.assign(
      async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        if (url === 'https://openrouter.ai/api/v1/models') return Response.json({ data });
        requests.push(JSON.parse(String(init?.body)));
        const reply = replies.shift();
        if (!reply) throw new Error('unscripted request');
        return reply;
      },
      { preconnect: fetch.preconnect },
    ),
  );
  await nativeSettings.save({ key, selection: tooled });
});
afterEach(async () => {
  api.mockRestore();
  await nativeSettings.save({ key: null, selection: null });
  replies.length = requests.length = 0;
  rmSync(root, { recursive: true, force: true });
});

const frame = (delta: unknown, finish: string) =>
  `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`;
const say = (text: string) => new Response(frame({ content: text }, 'stop'));
const act = (...calls: [string, Record<string, string>][]) =>
  new Response(
    frame(
      {
        tool_calls: calls.map(([name, input], index) => ({
          index,
          id: `call-${requests.length}-${index}`,
          function: { name, arguments: JSON.stringify(input) },
        })),
      },
      'tool_calls',
    ),
  );
const task = (from: string, to: string, box: string, message: string) =>
  act(
    ['Edit', { file_path: 'app.txt', old_string: from, new_string: to }],
    ['Edit', { file_path: spec, old_string: `- [ ] ${box}`, new_string: `- [x] ${box}` }],
    ['Commit', { message }],
  );

function chat(runs: Runs, resume?: string) {
  const s = new AgentSession(root, (host) => nativeDriver(host, routerTools(host), undefined, resume), resume ?? null);
  s.runs = runs;
  s.state.session.permissionMode = 'default';
  s.ask = async (_name, input) => ({ behavior: 'allow', updatedInput: input });
  return s;
}
const userTexts = (r: { messages: Message[] }) => r.messages.filter((m) => m.role === 'user').map((m) => m.content);

test('a native build runs each task in a fresh context, pauses when blocked and resumes after a restart', async () => {
  const saved = join(root, 'runs.json');
  const runs = new Runs(saved);
  replies.push(task('one', 'uno', 'First change', 'Edit first line'), say('Done.\nROUND: done first'));
  replies.push(say('Need a decision.\nROUND: blocked second needs input'));
  const s = chat(runs);
  s.build.start(`/build ${spec}`, { spec, request: '', until: null, auto: false });
  await waitFor(() => expect(runs.buildFor(s.id)?.why).toBe(BLOCKED), { timeout: 5000 });
  expect(requests.map((r) => userTexts(r).length)).toEqual([1, 1, 1]);
  expect(userTexts(requests[0])[0]).toContain('task 1 of 2');
  expect(userTexts(requests[2])[0]).toContain('task 2 of 2');
  expect(file(spec)).toContain('- [x] First change\n- [ ] Second change');
  expect(git('log', '--format=%s')).toBe('Edit first line\nStart');
  expect(existsSync(join(root, 'hooked'))).toBe(false);
  const session = s.state.session.sessionId;
  runs.flush();
  s.driver.close();

  const after = new Runs(saved);
  const run = after.list().find((r) => r.kind === 'build' && r.sessionId === session);
  if (!session || !run) throw new Error('no saved build');
  const back = chat(after, session);
  after.update(run.id, { chatId: back.id });
  back.build.kick();
  expect(requests).toHaveLength(3);
  replies.push(task('two', 'dos', 'Second change', 'Edit second line'), say('Done.\nROUND: done second'));
  replies.push(say('No problems found.\nROUND: done Reviewed.'), say('Recap: two commits.'));
  back.build.control('resume');
  await waitFor(() => expect(after.list().find((r) => r.id === run.id)?.state).toBe('done'), { timeout: 5000 });
  expect(userTexts(requests[3])).toHaveLength(1);
  expect(userTexts(requests[3])[0]).toContain('task 2 of 2');
  expect(file('app.txt')).toBe('uno\ndos\n');
  expect(file(spec)).toContain('- [x] First change\n- [x] Second change');
  expect(git('log', '--format=%s')).toBe('Edit second line\nEdit first line\nStart');
  expect(JSON.stringify(back.state.events)).not.toContain(key);
  back.close();
});

test('a task cut off in its first tool goes on in the same session, with its brief', async () => {
  const summaries: string[] = [];
  const link = {
    done: async (r: { summary: string }) => String(summaries.push(r.summary)),
    turnEnded: () => undefined,
  } as unknown as TaskLink;
  const open = (ask: AgentHost['ask'], resume?: string) => {
    const driver = (host: AgentHost) => nativeDriver(host, routerTools(host), undefined, resume);
    const s = new AgentSession(root, driver, resume ?? null, link);
    s.state.session.permissionMode = 'default';
    s.ask = ask;
    return s;
  };
  replies.push(act(['Commit', { message: 'Never answered' }]));
  let asked = false;
  const cut = open(() => {
    asked = true;
    return new Promise(() => undefined);
  });
  cut.sendPrompt('the brief');
  await waitFor(() => expect(asked).toBe(true));
  const id = cut.state.session.sessionId ?? '';
  replies.push(act(['mcp__agentview__task_done', { summary: 'Did it' }]), say('Done.'));
  const back = open(async (_name, input) => ({ behavior: 'allow', updatedInput: input }), id);
  back.sendPrompt('go on');
  await waitFor(() => expect(back.state.session.running).toBe(false));
  expect(userTexts(requests[1])).toEqual(['the brief', 'go on']);
  expect(summaries).toEqual(['Did it']);
  back.close();
  cut.close();
});

test('a busy provider makes the build wait to retry, a refused key does not', async () => {
  for (const [status, why] of [
    [503, /^Retrying at .*, the provider is overloaded$/],
    [401, /^The last turn failed$/],
  ] as const) {
    replies.push(new Response(null, { status }));
    const s = chat(new Runs());
    s.build.start(`/build ${spec}`, { spec, request: '', until: null, auto: false });
    await waitFor(() => expect(s.runs.buildFor(s.id)?.why).toMatch(why), { timeout: 5000 });
    s.close();
  }
});

test('a build on a model without tools or on a chat without tools is refused before work starts', async () => {
  await nativeSettings.save({ selection: { id: 'sample/plain:free', billing: 'free' } });
  const s = chat(new Runs());
  s.start();
  s.build.start(`/build ${spec}`, { spec, request: '', until: null, auto: false });
  await waitFor(() => expect(JSON.stringify(s.state.events)).toContain('has no tool support'));
  expect(s.runs.buildFor(s.id)).toBeUndefined();
  s.close();

  const bare = new AgentSession(root, (host: AgentHost) => nativeDriver(host));
  bare.build.start(`/build ${spec}`, { spec, request: '', until: null, auto: false });
  expect(JSON.stringify(bare.state.events)).toContain('Builds are unavailable in this chat');
  expect(bare.runs.buildFor(bare.id)).toBeUndefined();
  expect(requests).toHaveLength(0);
  bare.close();
});

test('the commit tool refuses option-like or multi-line messages and denied commits leave no commit', async () => {
  writeFileSync(join(root, 'app.txt'), 'changed\n');
  const host = {
    cwd: root,
    state: { session: { permissionMode: 'default', sessionId: 'test' } },
    ask: async () => ({ behavior: 'deny' }),
  } as unknown as AgentHost;
  const tools = routerTools(host);
  const call = (input: unknown) =>
    tools.run(
      { id: crypto.randomUUID(), type: 'function', function: { name: 'Commit', arguments: JSON.stringify(input) } },
      new AbortController().signal,
    );
  expect((await call({ message: '--amend' })).isError).toBe(true);
  expect((await call({ message: 'a\nb' })).isError).toBe(true);
  expect(await call({ message: 'Denied change' })).toEqual({ text: 'Permission denied', isError: true });
  expect(git('log', '--format=%s')).toBe('Start');
  const read = (file_path: string) =>
    tools.run(
      {
        id: crypto.randomUUID(),
        type: 'function',
        function: { name: 'Read', arguments: JSON.stringify({ file_path }) },
      },
      new AbortController().signal,
    );
  expect((await read(spec)).isError).toBe(false);
  writeFileSync(join(root, '.mekk/private.md'), 'x');
  expect((await read('.mekk/private.md')).isError).toBe(true);
  expect((await read('.mekk/specs/../private.md')).isError).toBe(true);
});
