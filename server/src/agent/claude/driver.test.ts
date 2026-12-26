import { describe, expect, it, vi } from 'bun:test';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentSession } from '../../session/session.js';
import type { CanUseTool, HookCallback } from '@anthropic-ai/claude-agent-sdk';
import { claudeSession } from './testSession.js';
import { agentOptions } from './options.js';
import { unattendedRules, type Unattended } from '../unattended.js';
import { workflowAgents } from './sessions/history.js';
import { historyFrom } from './sessions/transcript.js';
import type { ServerMessage } from '../../../../shared/protocol.js';

const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR!;

it('a task session says that Claude no longer has its session', () => {
  const s = claudeSession('/tmp/project', '11111111-2222-4333-8444-555555555555');
  const lost: string[] = [];
  Object.assign(s, { task: { lost: (why: string) => lost.push(why), turnEnded: () => undefined } });
  // What the CLI writes before it exits, seen with 2.1.354.
  const errors = ['No conversation found with session ID: 11111111-2222-4333-8444-555555555555'];
  const result = { type: 'result', subtype: 'error_during_execution', is_error: true, uuid: 'r', errors };
  (s.driver as unknown as { handle(m: unknown): void }).handle({
    ...result,
    startup_failure_reason: 'resume_target_not_found',
  });
  expect(lost).toEqual(errors);
});

describe('transcript sync', () => {
  const cwd = '/tmp/agentview-sync';
  const dir = path.join(CLAUDE_DIR, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  let n = 0;
  const line = (sessionId: string, type: 'user' | 'assistant', text: string, parent: string | null) => {
    const uuid = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
    const message =
      type === 'user' ? { role: 'user', content: text } : { role: 'assistant', content: [{ type: 'text', text }] };
    return {
      uuid,
      text: `${JSON.stringify({
        type,
        uuid,
        parentUuid: parent,
        sessionId,
        cwd,
        isSidechain: false,
        timestamp: new Date(1_800_000_000_000 + n * 1000).toISOString(),
        message,
      })}\n`,
    };
  };
  const texts = (s: AgentSession) =>
    s.state.events.flatMap((e) => (e.kind === 'user' || e.kind === 'assistant' ? [e.text] : []));
  async function setup() {
    mkdirSync(dir, { recursive: true });
    const sessionId = `11111111-2222-4333-8444-${String(++n).padStart(12, '0')}`;
    const file = path.join(dir, `${sessionId}.jsonl`);
    const a = line(sessionId, 'user', 'hello', null);
    const b = line(sessionId, 'assistant', 'hi there', a.uuid);
    writeFileSync(file, a.text + b.text);
    const s = claudeSession(cwd, sessionId);
    await s.loadHistory();
    const sent: ServerMessage[] = [];
    s.onMessage((m) => sent.push(m));
    const sync = () =>
      (s.driver as unknown as { watcher: { syncTranscript: (own: boolean) => Promise<void> } }).watcher.syncTranscript(
        false,
      );
    return { s, sessionId, file, last: b.uuid, sent, sync };
  }

  it('parses only appended lines and pushes the new history', async () => {
    const { s, sessionId, file, last, sent, sync } = await setup();
    expect(texts(s)).toEqual(['hello', 'hi there']);
    const parse = vi.spyOn(JSON, 'parse');
    const c = line(sessionId, 'user', 'next', last);
    const d = line(sessionId, 'assistant', 'done', c.uuid);
    appendFileSync(file, c.text + d.text.slice(0, 20));
    await sync();
    appendFileSync(file, d.text.slice(20));
    await sync();
    const lines = parse.mock.calls.filter(([t]) => typeof t === 'string' && t.includes('"sessionId"'));
    parse.mockRestore();
    expect(lines.map(([t]) => JSON.parse(t as string).uuid)).toEqual([c.uuid, d.uuid]);
    expect(texts(s)).toEqual(['hello', 'hi there', 'next', 'done']);
    expect(sent.filter((m) => m.type === 'init')).toHaveLength(2);
  });

  it('shows workflow agents live with an open query, once each, without releasing queued messages', async () => {
    const { s, sessionId, sent } = await setup();
    const owner = s.driver as unknown as { q: object | null; watcher: { syncWorkflows: () => Promise<void> } };
    owner.q = {};
    const sync = () => owner.watcher.syncWorkflows();
    const release = vi.spyOn(s.waiting, 'release');
    const wf = path.join(dir, sessionId, 'subagents', 'workflows', 'wf_live');
    const journal = path.join(wf, 'journal.jsonl');
    const stepId = (e: { kind: string }) => e.kind === 'tool_result' && 'toolUseId' in e && e.toolUseId === 't1';
    await sync();
    expect(sent).toEqual([]);
    mkdirSync(wf, { recursive: true });
    writeFileSync(
      journal,
      `${JSON.stringify({ type: 'started', key: 'k1', agentId: 'a1', label: 'impl', phase: 'build' })}\n`,
    );
    await sync();
    expect(sent).toEqual([]);
    s.pushEvent({ id: 'w1', kind: 'tool_use', name: 'Workflow', input: { name: 'ship' }, summary: '', at: 1 });
    s.pushEvent({
      id: 'w1:r',
      kind: 'tool_result',
      toolUseId: 'w1',
      text: 'Started.\nRun ID: wf_live',
      isError: false,
      at: 2,
    });
    sent.length = 0;
    release.mockClear();
    await sync();
    expect(sent.filter((m) => m.type === 'init')).toEqual([]);
    expect(sent.map((m) => m.type === 'event' && m.event.id)).toEqual(['wf_live:k1', 'wf_live:k1:agent']);
    expect(s.eventById('wf_live:k1:agent')).toMatchObject({ status: 'running', group: 'ship' });
    const step = {
      type: 'user',
      uuid: 'u-step',
      timestamp: new Date(1_800_000_100_000).toISOString(),
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
    };
    writeFileSync(path.join(wf, 'agent-a1.jsonl'), `${JSON.stringify(step)}\n`);
    appendFileSync(journal, `${JSON.stringify({ type: 'result', key: 'k1', agentId: 'a1', result: 'Built' })}\n`);
    sent.length = 0;
    await sync();
    const ids = sent.map((m) => m.type === 'event' && m.event.id);
    expect(ids).toEqual(expect.arrayContaining(['wf_live:k1:agent', 'wf_live:k1:result', 'u-step:0']));
    expect(s.eventById('wf_live:k1:agent')).toMatchObject({ status: 'done' });
    expect(release).not.toHaveBeenCalled();
    sent.length = 0;
    await sync();
    expect(sent).toEqual([]);
    expect(s.state.events.filter(stepId)).toHaveLength(1);
    const { runs } = await workflowAgents(cwd, sessionId);
    const msg = (uuid: string, type: string, content: unknown) =>
      ({
        type,
        uuid,
        session_id: 's',
        parent_tool_use_id: null,
        timestamp: new Date(1_800_000_000_000).toISOString(),
        message: { content },
      }) as never;
    const rebuilt = historyFrom(
      [
        msg('a', 'assistant', [{ type: 'tool_use', id: 'w1', name: 'Workflow', input: { name: 'ship' } }]),
        msg('r', 'user', [{ type: 'tool_result', tool_use_id: 'w1', content: 'Run ID: wf_live' }]),
      ],
      {},
      runs,
    ).events;
    expect(rebuilt.filter(stepId).map((e) => e.id)).toEqual(['u-step:0']);
  });
});

describe('agentOptions unattended', () => {
  const rules = unattendedRules('/w/job', { allowWrite: ['/extra'], allowedDomains: ['pypi.org'] }, [
    '/home/x/.claude-alt',
  ]);
  const build = (unattended?: Unattended) =>
    agentOptions({
      cwd: '/w/job',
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
      unattended,
    });

  it('disallows git push and gh only for an unattended chat', () => {
    expect(build(rules).disallowedTools).toEqual(expect.arrayContaining(['Bash(git push:*)', 'Bash(gh:*)']));
    expect(build().disallowedTools).not.toContain('Bash(gh:*)');
  });

  it('denies Read of the credential folders only for an unattended chat', () => {
    expect(build(rules).disallowedTools).toEqual(
      expect.arrayContaining([`Read(/${path.join(os.homedir(), '.ssh')}/**)`, 'Read(//home/x/.claude-alt/**)']),
    );
    expect(build().disallowedTools?.some((t) => t.startsWith('Read('))).toBe(false);
  });

  it('holds the sandbox, with no Chrome, only for an unattended chat', () => {
    const o = build(rules);
    expect(o.sandbox).toMatchObject({
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      filesystem: { allowWrite: ['/w/job', os.tmpdir(), '/extra'], denyWrite: ['/w/job/.git'] },
      network: { allowedDomains: ['pypi.org'] },
    });
    expect(o.sandbox?.filesystem?.denyRead).toEqual(
      expect.arrayContaining([
        path.join(os.homedir(), '.ssh'),
        path.join(os.homedir(), '.mekk'),
        path.join(os.homedir(), '.claude'),
        '/home/x/.claude-alt',
      ]),
    );
    expect(o.extraArgs).not.toHaveProperty('chrome');
    expect(o.mcpServers).not.toHaveProperty('browser');
    expect(JSON.stringify(o.systemPrompt)).not.toContain('Claude in Chrome');
    expect(JSON.stringify(build().systemPrompt)).toContain('Claude in Chrome');
    expect(build().sandbox).toBeUndefined();
    expect(build().extraArgs).toHaveProperty('chrome');
  });
});

describe('agentOptions lean', () => {
  const build = (lean: boolean) =>
    agentOptions({
      cwd: path.resolve(import.meta.dir, '../../../..'),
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
      lean,
    });

  it('gives a build chat the coding tools and Agent, no settings, no custom agents and only the agentview server', () => {
    const o = build(true);
    expect(o.tools).toEqual(['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'Agent']);
    expect(o.settingSources).toEqual([]);
    expect(o.agents).toEqual({});
    expect(Object.keys(o.mcpServers ?? {})).toEqual(['agentview']);
    expect(o.allowedTools).toEqual(['mcp__agentview__set_status']);
    expect(o.env?.ENABLE_CLAUDEAI_MCP_SERVERS).toBe('false');
    expect((o.systemPrompt as { append: string }).append).toContain('# Mekk');
  });
});
