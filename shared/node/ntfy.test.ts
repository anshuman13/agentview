import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { promises as realFs } from 'node:fs';
import { stubGlobal, unstubAllGlobals } from '../../testing.js';

const files = { observe: '' };
vi.mock('node:fs/promises', () => ({
  ...realFs,
  readFile: vi.fn(async () => {
    if (!files.observe) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return files.observe;
  }),
}));
const { headline, pushNtfy, topicWarning } = await import('./ntfy.js');

describe('pushNtfy', () => {
  const sent = vi.fn(async () => new Response(''));
  beforeEach(() => {
    stubGlobal('fetch', sent);
    delete process.env.AGENTVIEW_NTFY;
    files.observe = '';
  });
  afterEach(() => {
    unstubAllGlobals();
    sent.mockClear();
  });

  it('posts only the title and click link to a public ntfy.sh topic without a token', async () => {
    process.env.AGENTVIEW_NTFY = 'my topic';
    expect(await pushNtfy('Claude finished in repo', 'Fix the thing', 'Done', 'http://localhost:5173/?chat=c1')).toBe(
      true,
    );
    expect(sent).toHaveBeenCalledWith('https://ntfy.sh/my%20topic', {
      method: 'POST',
      headers: { Title: 'Claude finished in repo', Click: 'http://localhost:5173/?chat=c1' },
      body: '',
      signal: expect.any(AbortSignal),
    });
  });

  it('sends the chat text with a bearer token from observe.json', async () => {
    files.observe = JSON.stringify({ ntfy: 'my-topic', ntfyToken: 'tk_x' });
    await pushNtfy('Claude finished in repo', 'Fix the thing', 'Done', '');
    const [url, init] = sent.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://ntfy.sh/my-topic');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tk_x');
    expect(init.body).toBe('Fix the thing\nDone');
  });

  it('takes a full URL from observe.json and encodes non-ASCII titles', async () => {
    files.observe = JSON.stringify({ ntfy: 'https://ntfy.example.com/agents' });
    await pushNtfy('Claude needs you in café', '', 'Allow?', 'http://x');
    const [url, init] = sent.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://ntfy.example.com/agents');
    expect((init.headers as Record<string, string>).Title).toBe(
      `=?UTF-8?B?${Buffer.from('Claude needs you in café').toString('base64')}?=`,
    );
    expect(init.body).toBe('Allow?');
  });

  it('counts a timeout and a network error as failed', async () => {
    files.observe = '{"ntfy":"topic"}';
    sent.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));
    expect(await pushNtfy('t', 's', 'b', 'http://x')).toBe(false);
    sent.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await pushNtfy('t', 's', 'b', 'http://x')).toBe(false);
  });

  it('sends nothing without a topic', async () => {
    files.observe = '{"repos":{}}';
    expect(await pushNtfy('t', 's', 'b', 'http://x')).toBe(false);
    expect(files.observe).toBe('{"repos":{}}');
    expect(sent).not.toHaveBeenCalled();
  });

  it('sends nothing when the topic is off', async () => {
    files.observe = '{"ntfy":"off"}';
    expect(await pushNtfy('t', 's', 'b', 'http://x')).toBe(false);
    expect(sent).not.toHaveBeenCalled();
  });
});

it('headline leads with the first line of the result', () => {
  expect(headline('\n## **Backup done**: 3 files\nmore', 'Backup')).toBe('Backup done: 3 files');
  expect(headline('- 2 PRs merged', 'Job')).toBe('2 PRs merged');
  expect(headline('  \n', 'Backup')).toBe('Backup');
  expect(headline('x'.repeat(100), 'Job')).toHaveLength(80);
});

describe('topicWarning', () => {
  it('warns about a short public ntfy.sh topic without a token', () => {
    expect(topicWarning('mypush', '')).toContain('guessable');
    expect(topicWarning('https://ntfy.sh/mypush', '')).toContain('guessable');
  });

  it('says nothing for a long topic, a token or a self-hosted server', () => {
    expect(topicWarning('k3v9-agentview-x81qz7wpd', '')).toBe('');
    expect(topicWarning('mypush', 'tk_secret')).toBe('');
    expect(topicWarning('https://push.example.org/mypush', '')).toBe('');
  });

  it('measures a bare name as written and decodes only a URL path', () => {
    expect(() => topicWarning('ab%zz', '')).not.toThrow();
    expect(topicWarning('ab%zz', '')).toContain('"ab%zz"');
    expect(topicWarning('abc%41', '')).toContain('"abc%41"');
    expect(topicWarning('https://ntfy.sh/abc%41', '')).toContain('"abcA"');
    expect(topicWarning('https://ntfy.sh/ab%zz', '')).toContain('"ab%zz"');
  });
});
