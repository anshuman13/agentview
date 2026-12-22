import { expect, test } from 'bun:test';
import { agentOptions } from '../claude/options.js';
import { threadParams } from '../codex/options.js';
import { REPLY_RULES, WRITING_RULES, statusTool } from './status.js';

const claude = (lean: boolean) => {
  const o = agentOptions({ cwd: '/tmp', chat: () => null, lean } as unknown as Parameters<typeof agentOptions>[0]);
  return (o.systemPrompt as { append: string }).append;
};
const count = (text: string, rules = REPLY_RULES) => text.split(rules).length - 1;

// OpenRouter's half is in openrouter/turn.test.ts, on the request it sends.
test('Claude and Codex chats get the reply rule once, a lean build task keeps its own, and all get the writing rule', () => {
  for (const text of [claude(false), threadParams('chat-1', '/tmp').developerInstructions]) {
    expect(count(text)).toBe(1);
    expect(text).not.toContain('one or two short sentences');
    expect(text).not.toContain('Pass important');
  }
  expect(count(claude(true))).toBe(0);
  for (const text of [claude(false), claude(true), threadParams('chat-1', '/tmp').developerInstructions])
    expect(count(text, WRITING_RULES)).toBe(1);
  expect(statusTool.schema).not.toHaveProperty('important');
});
