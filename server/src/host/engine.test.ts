import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { listAll } from '../agent/allChats.js';
import { noteTaskSession } from '../agent/taskSessions.js';
import { callTool, toolsFor } from '../agent/tools/index.js';
import type { ToolCtx } from '../agent/tools/tool.js';
import type { TaskLink, Transcripts } from '../agent/types.js';
import { EMPTY_SETTINGS, loadSettings, saveSettings, SETTINGS_FILE } from '../settings.js';
import { startEngineBuild } from './engine.js';

test('the engine is on by default, and turned off it starts nothing', async () => {
  expect(EMPTY_SETTINGS.buildEngine).toBe(true);
  // Saving another setting does not keep today's default for good.
  await saveSettings({ ...loadSettings(), macLabel: '' });
  expect(readFileSync(SETTINGS_FILE, 'utf8')).not.toContain('buildEngine');
  await saveSettings({ ...loadSettings(), buildEngine: false });
  const run = { provider: 'claude', runtime: 'claude-sdk', home: '/tmp', chat: 's', title: 'X' } as const;
  await expect(startEngineBuild({ cwd: '/tmp', spec: '.mekk/specs/x.md', ...run }, { chatId: 'c' })).rejects.toThrow(
    'engine is off',
  );
  await saveSettings({ ...loadSettings(), buildEngine: true });
  expect(loadSettings().buildEngine).toBe(true);
});

test('a task session has no row in the chat list', async () => {
  const chat = (sessionId: string) => ({ sessionId, title: sessionId, cwd: '/tmp', gitBranch: null, lastModified: 1 });
  const store = { list: async () => [chat('mine'), chat('of-a-task')] } as unknown as Transcripts;
  await noteTaskSession('of-a-task', 'b');
  expect((await listAll([store])).map((s) => s.sessionId)).toEqual(['mine']);
});

test('only a task session has task_done and task_blocked, and a question needs two answers', async () => {
  const asked: unknown[] = [];
  const task = { blocked: (q: unknown) => asked.push(q) && 'asked' } as unknown as TaskLink;
  const ctx = { cwd: '/tmp', chatId: 'c', provider: 'claude', host: { task } } as unknown as ToolCtx;
  const names = (on: Parameters<typeof toolsFor>[0]) => toolsFor(on).map((t) => t.name);
  expect(names(false)).not.toContain('task_done');
  expect(names(true)).toEqual(expect.arrayContaining(['set_status', 'task_done', 'task_blocked']));
  // A step of the end has its own tool, and cannot ask you anything.
  expect(names('review').filter((n) => /_done$|_blocked$/.test(n))).toEqual(['review_done']);
  await expect(callTool('task_done', { summary: 'x' }, ctx)).rejects.toThrow('No tool');
  const one = [{ answer: 'Red', result: 'It stands out' }];
  await expect(callTool('task_blocked', { question: 'Which?', answers: one }, ctx, toolsFor(true))).rejects.toThrow();
  const answers = [...one, { answer: 'Grey', result: 'It is calm' }];
  expect(await callTool('task_blocked', { question: 'Which?', answers }, ctx, toolsFor(true))).toBe('asked');
  expect(asked).toHaveLength(1);
});
