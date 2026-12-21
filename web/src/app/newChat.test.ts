import { afterAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../testing';

// Later test files expect the real globals, not this file's stubs.
afterAll(unstubAllGlobals);

const noop = () => {
  // A stub: the code under test may call it, and the test has nothing to check there.
};

const data = new Map<string, string>();
stubGlobal('localStorage', {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => void data.set(k, v),
});
stubGlobal('document', { title: '', hidden: false, addEventListener: noop });
const send = vi.fn();
const prompt = vi.fn();
// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const realModules = {
  './store/send': { ...(await import('./store/send')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(realModules)) vi.mock(name, () => mod);
});
vi.mock('./store/send', () => ({ send, prompt }));
const { appSettings } = await import('./appSettings');
const { rememberModel, rememberModels, startModel, startProvider } = await import('./newChat');

const options = [
  { id: 'claude', label: 'Claude', modelSet: 'claude', enabled: true },
  { id: 'openrouter', label: 'OpenRouter', modelSet: 'claude', enabled: true },
  { id: 'codex', label: 'Codex', modelSet: 'codex', enabled: true },
] as const;
const models = (...values: string[]) => values.map((value) => ({ value, displayName: value }));

describe('start model', () => {
  beforeEach(() => {
    data.clear();
    appSettings.patch({ providers: [...options], defaultProvider: 'claude' });
  });

  it('keeps a last model per set and sends it only while the set lists it', () => {
    rememberModels('claude', models('opus', 'sonnet'));
    rememberModels('codex', models('gpt-5'));
    rememberModel('claude', 'sonnet');
    rememberModel('codex', 'gpt-5');
    expect(startModel()).toBe('sonnet');
    expect(startModel('openrouter')).toBe('sonnet');
    expect(startModel('codex')).toBe('gpt-5');
    rememberModels('claude', models('opus'));
    expect(startModel()).toBeUndefined();
  });

  it('starts on the default provider while it is enabled, else the first enabled one', () => {
    expect(startProvider('codex', [...options])).toBe('codex');
    expect(
      startProvider('codex', [{ ...options[0], enabled: false }, options[1], { ...options[2], enabled: false }]),
    ).toBe('openrouter');
    expect(startProvider('codex', [])).toBe('codex');
  });
});
