import { describe, expect, it, vi } from 'bun:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CanUseTool, HookCallback } from '@anthropic-ai/claude-agent-sdk';
import type { OpenRouterSettings } from './openrouter.js';

// The settings file lives in AGENTVIEW_LIMITS_DIR; a run without the preload still writes to a temp folder.
process.env.AGENTVIEW_LIMITS_DIR ??= mkdtempSync(path.join(os.tmpdir(), 'openrouter-'));
const { agentOptions } = await import('./options.js');
const { loadOpenRouter, openRouterEnv, openRouterView, saveOpenRouter } = await import('./openrouter.js');

const settings: OpenRouterSettings = {
  key: 'sk-or-test-1234567890',
  default: 'sonnet',
  models: { sonnet: 'vendor/model-a', haiku: 'vendor/model-b' },
};

const build = (openrouter: OpenRouterSettings | null) =>
  agentOptions({
    cwd: '/tmp',
    host: { setStatus: vi.fn(), openFile: vi.fn(), phoneAlarm: vi.fn() },
    chat: () => null,
    canUseTool: vi.fn() as unknown as CanUseTool,
    beforeAgent: vi.fn() as unknown as HookCallback,
    beforeEdit: vi.fn() as unknown as HookCallback,
    beforeStatus: vi.fn() as unknown as HookCallback,
    beforeBash: vi.fn() as unknown as HookCallback,
    beforeSearch: vi.fn() as unknown as HookCallback,
    onSubagentStart: vi.fn() as unknown as HookCallback,
    beforeTool: vi.fn() as unknown as HookCallback,
    afterTool: vi.fn() as unknown as HookCallback,
    onStop: vi.fn() as unknown as HookCallback,
    onPrompt: vi.fn() as unknown as HookCallback,
    openrouter,
  });

describe('openrouter', () => {
  it('starts a chat with that env and without the Fable agent, and leaves Claude chats alone', () => {
    const on = build(settings);
    expect(on.env).toMatchObject(openRouterEnv(settings));
    expect(on.agents).toEqual({});
    const off = build(null);
    expect(off.env?.ANTHROPIC_BASE_URL).toBe(process.env.ANTHROPIC_BASE_URL);
    expect(Object.keys(off.agents ?? {})).toEqual(['big-bro']);
  });

  it('disallows WebSearch when a slot is not an Anthropic model', () => {
    expect(build(settings).disallowedTools).toContain('WebSearch');
    expect(build({ ...settings, models: { sonnet: 'anthropic/claude-sonnet' } }).disallowedTools).not.toContain(
      'WebSearch',
    );
    expect(build(null).disallowedTools).not.toContain('WebSearch');
  });

  it('is off without a key or a model, keeps the saved key on an empty one and masks it', async () => {
    expect(loadOpenRouter()).toBeNull();
    await saveOpenRouter({ key: '', models: { sonnet: 'vendor/model-a' } });
    expect(loadOpenRouter()).toBeNull();
    const view = await saveOpenRouter({
      key: settings.key,
      default: 'haiku',
      models: { sonnet: ' vendor/model-a ', opus: '' },
    });
    expect(view).toEqual({
      hasKey: true,
      maskedKey: '********',
      default: 'haiku',
      models: { sonnet: 'vendor/model-a' },
    });
    expect(loadOpenRouter()).toEqual({ key: settings.key, default: 'sonnet', models: { sonnet: 'vendor/model-a' } });
    await saveOpenRouter({ key: '', models: { sonnet: 'vendor/model-c' } });
    expect(loadOpenRouter()?.key).toBe(settings.key);
    expect(JSON.stringify(openRouterView())).not.toContain(settings.key);
    expect(readFileSync(`${process.env.AGENTVIEW_LIMITS_DIR}/openrouter.json`, 'utf8')).toContain(settings.key);
  });
});
