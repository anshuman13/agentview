import { describe, expect, it } from 'bun:test';
import type { Account } from '../../../shared/protocol.js';
import { AskLimitError, ask } from './ask.js';
import type { OneShotInput } from './claude/oneShot.js';

const message = { id: 'm1', model: 'haiku', usage: { input_tokens: 10, output_tokens: 4 } };

function fakes(limited = false) {
  const calls: { account: string; chat: string | null; message: unknown }[] = [];
  const shots: OneShotInput[] = [];
  const roots: string[] = [];
  return {
    calls,
    shots,
    roots,
    d: {
      personalRoot: () => '/p',
      freshAccount: (cwd: string): Account => {
        roots.push(cwd);
        return 'main';
      },
      verifyLimit: async () => limited,
      oneShot: async (i: OneShotInput) => {
        shots.push(i);
        return { text: 'hi', structured: null, error: '', messages: [message] };
      },
      recordCall: (account: string, chat: string | null, m: unknown) => {
        calls.push({ account, chat, message: m });
        return true;
      },
    },
  };
}

describe('ask', () => {
  it('records each message under the account and ask:<caller>', async () => {
    const f = fakes();
    const r = await ask({ prompt: 'q', webSearch: false, model: 'haiku', caller: 'novel-reader' }, f.d);
    expect(r.text).toBe('hi');
    expect(f.roots).toEqual(['/p']);
    expect(f.calls).toEqual([{ account: 'main', chat: 'ask:novel-reader', message }]);
  });

  it('gives web tools only when asked', async () => {
    const f = fakes();
    await ask({ prompt: 'q', webSearch: true, model: 'haiku', caller: 'x' }, f.d);
    await ask({ prompt: 'q', webSearch: false, model: 'haiku', caller: 'x' }, f.d);
    expect(f.shots.map((s) => s.tools)).toEqual([['WebSearch', 'WebFetch'], []]);
  });

  it('refuses when the account is at its limit', async () => {
    const f = fakes(true);
    await expect(ask({ prompt: 'q', webSearch: false, model: 'haiku', caller: 'x' }, f.d)).rejects.toBeInstanceOf(
      AskLimitError,
    );
    expect(f.shots).toEqual([]);
  });
});
