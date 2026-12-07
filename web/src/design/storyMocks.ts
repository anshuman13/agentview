import { createRequire } from 'node:module';
import { vi } from 'bun:test';
import { stubGlobal } from '../../../testing';

const noop = () => {
  // A stub: the code under test may call it, and the test has nothing to check there.
};

const react = createRequire(import.meta.url)('react') as typeof import('react');
const { useSyncExternalStore } = react;

const doc = {
  documentElement: { dataset: {}, style: {} },
  visibilityState: 'visible',
  addEventListener: noop,
  removeEventListener: noop,
};
stubGlobal('document', doc);
stubGlobal('window', {
  matchMedia: () => ({ matches: false }),
  addEventListener: noop,
  removeEventListener: noop,
});
stubGlobal('matchMedia', () => ({ matches: false }));
stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop });
stubGlobal('location', { search: '', hash: '' });

vi.mock('react', () => ({
  ...react,
  useSyncExternalStore: (subscribe: never, get: () => unknown) => useSyncExternalStore(subscribe, get, get),
}));
