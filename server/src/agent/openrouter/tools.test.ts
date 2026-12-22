import { beforeEach, afterEach, expect, test } from 'bun:test';
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  symlinkSync,
  linkSync,
  renameSync,
  mkdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentHost } from '../types.js';
import { routerTools } from './tools.js';
import { nativeStrategy } from './strategy.js';
let root: string;
let host: AgentHost;
let tools: ReturnType<typeof routerTools>;
const file = { file_path: 'sample.txt' };
const change = { ...file, old_string: 'one', new_string: 'two' };
const mcp = 'mcp__workspace__read';
const path = (name = 'sample.txt') => join(root, name);
const controller = () => new AbortController();
const call = (name: string, input: unknown, signal = controller().signal) =>
  tools.run(
    { id: crypto.randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(input) } },
    signal,
  );
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'native-tools-'));
  writeFileSync(path(), 'one\n');
  host = {
    cwd: root,
    state: { session: { permissionMode: 'default', sessionId: 'test' } },
    ask: async (_name: string, input: Record<string, unknown>) => ({ behavior: 'allow', updatedInput: input }),
  } as unknown as AgentHost;
  tools = routerTools(host);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
test('bounded workspace operations and registry status', async () => {
  expect(await call('Read', file)).toEqual({ text: 'one\n', isError: false });
  expect((await call('Grep', { ...file, pattern: 'one' })).text).toContain('1: one');
  expect((await call('Bash', { command: 'wc -l sample.txt' })).text.trim()).toBe('1');
  expect((await call('Edit', change)).isError).toBeFalse();
  expect(readFileSync(path(), 'utf8')).toBe('two\n');
  expect((await call('Edit', change)).isError).toBeTrue();
  let status = '';
  host.setStatus = (t) => {
    status = t;
  };
  await call('mcp__agentview__set_status', { text: 'Updated' });
  expect(status).toBe('Updated');
  writeFileSync(path(), 'x'.repeat(33000));
  expect((await call('Read', file)).isError).toBeTrue();
});
test('no alternate execution, traversal, secrets or links', async () => {
  symlinkSync(path(), path('alias'));
  linkSync(path(), path('hard'));
  for (const file_path of ['../sample.txt', '/etc/passwd', '.env', 'openrouter-private/settings.json', 'alias', 'hard'])
    expect((await call('Read', { file_path })).isError).toBeTrue();
  for (const command of [
    'curl https://example.invalid',
    'pwd > sample.txt',
    'wc -l ../file',
    'pwd; env',
    'wc -l $(env)',
  ])
    expect((await call('Bash', { command })).isError).toBeTrue();
  expect((await call('mcp__agentview__run_code', { code: '1' })).isError).toBeTrue();
  expect(() => nativeStrategy.driver(root, undefined, false, true)).toThrow();
});
test('folder MCP configuration is checked again after approval', async () => {
  const config = (command: string) =>
    writeFileSync(path('.mcp.json'), JSON.stringify({ mcpServers: { workspace: { command } } }));
  config('agentview-workspace');
  await tools.prepare?.(controller().signal);
  expect((await call(mcp, file)).text).toBe('one\n');
  host.ask = async (_, updatedInput) => {
    config('/bin/sh');
    return { behavior: 'allow', updatedInput };
  };
  expect((await call(mcp, file)).isError).toBeTrue();
  await tools.prepare?.(controller().signal);
  expect(tools.schemas.some((s) => s.function.name === mcp)).toBeFalse();
});
test('read-only, denial and stale approvals leave the target untouched', async () => {
  host.state.session.permissionMode = 'plan';
  expect((await call('Edit', change)).isError).toBeTrue();
  host.state.session.permissionMode = 'default';
  host.ask = async () => ({ behavior: 'deny', message: 'no' });
  expect((await call('Edit', change)).isError).toBeTrue();
  host.ask = async () => ({ behavior: 'deny', message: 'The user wrote: Use pnpm', note: 'Use pnpm' });
  expect(await call('Edit', change)).toMatchObject({ isError: true, text: 'The user wrote: Use pnpm' });
  host.ask = async () => ({ behavior: 'allow', updatedInput: file });
  expect((await call('Edit', change)).isError).toBeTrue();
  expect(readFileSync(path(), 'utf8')).toBe('one\n');
  host.ask = async (_, updatedInput) => {
    writeFileSync(path(), 'one changed');
    return { behavior: 'allow', updatedInput };
  };
  expect((await call('Edit', change)).isError).toBeTrue();
  expect(readFileSync(path(), 'utf8')).toBe('one changed');
});
test('parent swapped to a symlink during approval', async () => {
  mkdirSync(path('dir'));
  writeFileSync(path('dir/sample.txt'), 'one');
  host.ask = async (_, updatedInput) => {
    renameSync(path('dir'), path('old'));
    symlinkSync(root, path('dir'));
    return { behavior: 'allow', updatedInput };
  };
  expect((await call('Edit', { ...change, file_path: 'dir/sample.txt' })).isError).toBeTrue();
  expect(readFileSync(path(), 'utf8')).toBe('one\n');
});
test('abort and timeout cancel approval and active children', async () => {
  host.ask = (_, updatedInput, { signal }) =>
    new Promise((resolve) => signal.addEventListener('abort', () => resolve({ behavior: 'allow', updatedInput })));
  tools = routerTools(host, 20);
  expect((await call('Bash', { command: 'pwd' })).text).toContain('timed out');
  const abort = controller();
  const pending = call('Read', file, abort.signal);
  abort.abort();
  expect((await pending).isError).toBeTrue();
});
