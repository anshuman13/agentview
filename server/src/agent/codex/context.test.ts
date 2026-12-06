import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'bun:test';
import { codexContextUsage, postCompact, rolloutParts } from './context.js';

const rollout = (name: string) =>
  readFileSync(new URL(`./fixtures/rollout-${name}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n');
const base = 'You are Codex, a coding agent. Be brief.'.length;
const agentsMd = '# AGENTS.md instructions for /tmp/proj\n\nRun tests before committing.'.length;

describe('rolloutParts', () => {
  it('sizes the system prompt, tools and AGENTS.md of a normal rollout', () => {
    const parts = rolloutParts(rollout('normal'));
    const dev = ['Sandbox: workspace write.', 'This chat runs inside AgentView.', 'Use short replies.'].join('').length;
    expect(parts.system).toBe(base + dev);
    expect(parts.tools).toBeGreaterThan(100);
    expect(parts.memory).toBe(agentsMd);
    expect(parts.compacted).toBeNull();
  });

  it('takes the newest compaction and resets the parts to its history', () => {
    const parts = rolloutParts(rollout('compacted'));
    expect(parts.system).toBe(base + 'This chat runs inside AgentView.'.length);
    expect(parts.memory).toBe(0);
    expect(parts.compacted).toBeGreaterThan('Now explain the test setup.'.length);
    expect(postCompact(parts)).toBe(Math.round((parts.system + parts.tools + parts.memory + parts.compacted!) / 4));
  });

  it('reads zero for parts a rollout lacks and skips bad lines', () => {
    const parts = rolloutParts([...rollout('missing'), 'not json']);
    expect(parts).toEqual({ system: 'Sandbox: read only.'.length, tools: 0, memory: 0, compacted: null });
    expect(postCompact(parts)).toBeNull();
  });
});

describe('codexContextUsage', () => {
  const window = 272000;
  const sumUp = (u: ReturnType<typeof codexContextUsage>) => u!.rows.reduce((n, r) => n + r.tokens, 0);

  it('lists Claude rows in order and fills the window', () => {
    const u = codexContextUsage({ system: 24000, tools: 40000, memory: 6000, compacted: null }, 70000, window)!;
    expect(u.rows.map((r) => [r.name, r.tokens, r.kind])).toEqual([
      ['System prompt', 6000, 'used'],
      ['System tools', 10000, 'used'],
      ['Memory files', 1500, 'used'],
      ['Messages', 52500, 'used'],
      ['Free space', 147600, 'free'],
      ['Autocompact buffer', 54400, 'buffer'],
    ]);
    expect(sumUp(u)).toBe(window);
    expect(u.total).toBe(70000);
    expect(u.max).toBe(window);
  });

  it('scales the parts down to the total', () => {
    const u = codexContextUsage({ system: 40000, tools: 40000, memory: 0, compacted: null }, 10000, window)!;
    const used = u.rows.filter((r) => r.kind === 'used');
    expect(used.reduce((n, r) => n + r.tokens, 0)).toBe(10000);
    expect(used.find((r) => r.name === 'System prompt')!.tokens).toBe(5000);
    expect(sumUp(u)).toBe(window);
  });

  it('shows only messages without a rollout, and nothing without a total', () => {
    const u = codexContextUsage(null, 64000, window)!;
    expect(u.rows.map((r) => r.name)).toEqual(['Messages', 'Free space', 'Autocompact buffer']);
    expect(u.rows[0].tokens).toBe(64000);
    expect(codexContextUsage(null, null, window)).toBeNull();
    expect(codexContextUsage(rolloutParts(rollout('normal')), 0, window)).toBeNull();
  });
});
