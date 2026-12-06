import { compactAt, type ContextUsage } from '../../../../shared/protocol.js';

export const CHARS_PER_TOKEN = 4;

// Sizes in characters of what a Codex rollout puts in the context besides the conversation.
export type RolloutParts = { system: number; tools: number; memory: number; compacted: number | null };

const AGENTS_MD = '# AGENTS.md instructions';

type Item = {
  type?: string;
  role?: string;
  tools?: unknown;
  content?: Array<{ text?: string }>;
  encrypted_content?: string;
};

export function rolloutParts(lines: string[]): RolloutParts {
  let base = '';
  let tools = 0;
  let developer = new Set<string>();
  let memory = new Set<string>();
  let compacted: number | null = null;

  const take = (item: Item) => {
    if (item.type === 'additional_tools') {
      tools = JSON.stringify(item.tools ?? []).length;
      return true;
    }
    if (item.type !== 'message') return false;
    const texts = (item.content ?? []).map((c) => c.text ?? '');
    if (item.role === 'developer') {
      for (const t of texts) if (t && t !== base) developer.add(t);
      return true;
    }
    const agents = texts.filter((t) => t.startsWith(AGENTS_MD));
    for (const t of agents) memory.add(t);
    return agents.length > 0;
  };

  for (const line of lines) {
    let row: {
      type?: string;
      payload?: Item & { base_instructions?: { text?: string }; replacement_history?: Item[] };
    };
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const p = row.payload;
    if (!p) continue;
    if (row.type === 'session_meta') base = p.base_instructions?.text ?? '';
    else if (row.type === 'response_item') take(p);
    else if (row.type === 'compacted') {
      developer = new Set();
      memory = new Set();
      compacted = 0;
      for (const item of p.replacement_history ?? []) {
        if (take(item)) continue;
        compacted +=
          (item.content ?? []).reduce((n, c) => n + (c.text?.length ?? 0), 0) + (item.encrypted_content?.length ?? 0);
      }
    }
  }
  const sum = (s: Set<string>) => [...s].reduce((n, t) => n + t.length, 0);
  return { system: base.length + sum(developer), tools, memory: sum(memory), compacted };
}

const tokens = (chars: number) => Math.round(chars / CHARS_PER_TOKEN);

// The estimated context right after the newest compaction, or null when the rollout has none yet.
export function postCompact(parts: RolloutParts): number | null {
  if (parts.compacted === null) return null;
  return tokens(parts.system + parts.tools + parts.memory + parts.compacted);
}

export function codexContextUsage(
  parts: RolloutParts | null,
  total: number | null | undefined,
  window: number | null | undefined,
): ContextUsage | null {
  if (!total || !window) return null;
  let fixed = parts ? [tokens(parts.system), tokens(parts.tools), tokens(parts.memory)] : [0, 0, 0];
  const sum = fixed.reduce((a, b) => a + b, 0);
  if (sum > total) fixed = fixed.map((n) => Math.floor((n * total) / sum));
  const [system, tools, memory] = fixed;
  const messages = Math.max(0, total - system - tools - memory);
  const buffer = window - compactAt(window);
  const used = system + tools + memory + messages;
  const rows: ContextUsage['rows'] = [];
  if (parts) {
    rows.push(
      { id: 'system_prompt', name: 'System prompt', tokens: system, kind: 'used' },
      { id: 'system_tools', name: 'System tools', tokens: tools, kind: 'used' },
      { id: 'memory_files', name: 'Memory files', tokens: memory, kind: 'used' },
    );
  }
  rows.push(
    { id: 'messages', name: 'Messages', tokens: messages, kind: 'used' },
    { id: 'free_space', name: 'Free space', tokens: Math.max(0, window - buffer - used), kind: 'free' },
    { id: 'autocompact_buffer', name: 'Autocompact buffer', tokens: buffer, kind: 'buffer' },
  );
  return { total, max: window, rows };
}
