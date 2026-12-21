import { z } from 'zod';
import { expect, test } from 'bun:test';
import { callTool } from './index.js';
import { mcpReply } from './mcp.js';
import { defineTool } from './tool.js';

const fake = defineTool({
  name: 'echo',
  description: 'Echo the chat id and text',
  schema: { text: z.string() },
  handler: async ({ text }, { chatId }) => `${chatId}:${text}`,
});

test('tools/call hands the name and arguments to the caller and turns a throw into an error result', async () => {
  const seen: unknown[] = [];
  const ok = await mcpReply(
    { id: 2, method: 'tools/call', params: { name: 'echo', arguments: { text: 'hi' } } },
    [fake],
    async (name, args) => {
      seen.push([name, args]);
      return 'done';
    },
  );
  expect(seen).toEqual([['echo', { text: 'hi' }]]);
  expect(ok).toMatchObject({ id: 2, result: { content: [{ type: 'text', text: 'done' }] } });
  const bad = await mcpReply({ id: 3, method: 'tools/call', params: { name: 'echo' } }, [fake], async () =>
    Promise.reject(new Error('boom')),
  );
  expect(bad).toMatchObject({ result: { isError: true, content: [{ text: 'boom' }] } });
  expect(await mcpReply({ method: 'notifications/initialized' }, [fake], async () => '')).toBeNull();
});

test('callTool runs the handler with the chat and rejects bad arguments', async () => {
  const ctx = {
    cwd: '/tmp',
    chatId: 'chat-1',
    provider: 'claude' as const,
    host: { setStatus: () => undefined, openFile: () => undefined, phoneAlarm: async () => '' },
  };
  expect(await callTool('echo', { text: 'hi' }, ctx, [fake])).toBe('chat-1:hi');
  await expect(callTool('echo', { text: 1 }, ctx, [fake])).rejects.toThrow();
  await expect(callTool('nope', {}, ctx, [fake])).rejects.toThrow('No tool nope');
});
