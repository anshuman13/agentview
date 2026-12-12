import { query } from '@anthropic-ai/claude-agent-sdk';
import type { Account } from '../../../../shared/protocol.js';
import { configDir, stopOnOverage } from './accounts.js';

// One Haiku turn with no tools or settings; '' when it fails, is aborted after `timeout` ms or answers nothing.
export async function haiku(prompt: string, account: Account, timeout: number) {
  const dir = configDir(account);
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), timeout);
  try {
    const q = query({
      prompt,
      options: {
        model: 'haiku',
        persistSession: false,
        settingSources: [],
        maxTurns: 1,
        tools: [],
        thinking: { type: 'disabled' },
        abortController,
        // biome-ignore lint/style/noProcessEnv: the SDK child inherits the server's environment
        env: { ...process.env, ...(dir && { CLAUDE_CONFIG_DIR: dir }) },
      },
    });
    for await (const m of q) {
      stopOnOverage(account, m);
      if (m.type === 'result') return m.subtype === 'success' ? m.result : '';
    }
    return '';
  } finally {
    clearTimeout(timer);
  }
}
