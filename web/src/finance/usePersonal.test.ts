import { beforeEach, describe, expect, it, vi } from 'bun:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const react = require('react') as typeof import('react');
vi.mock('react', () => ({
  ...react,
  useState: (v: unknown) => [v, () => {}],
  useRef: (current: unknown) => ({ current }),
  useCallback: (f: unknown) => f,
  useEffect: (run: () => void) => {
    run();
  },
}));
const fetchJson = vi.fn(() => Promise.resolve({ data: {}, investments: null }));
vi.mock('../app/api', () => ({ apiUrl: (p: string) => p, fetchJson, postJson: fetchJson }));

const { usePersonal } = await import('./usePersonal');

describe('usePersonal', () => {
  beforeEach(() => fetchJson.mockClear());

  it('sends no request while hidden', () => {
    usePersonal(false);
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it('fetches the personal route when shown', () => {
    usePersonal(true);
    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(fetchJson.mock.calls[0]).toEqual(['/api/finance/personal'] as never);
  });
});
