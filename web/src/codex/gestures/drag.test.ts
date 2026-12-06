import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../testing';

vi.mock('react', () => ({ useRef: (v: unknown) => ({ current: v }), useState: (v: unknown) => [v, () => {}] }));

const { useDrag } = await import('./drag');

type Handler = (ev: unknown) => void;
let handlers: Record<string, Handler>;
let target: unknown;

beforeEach(() => {
  vi.useFakeTimers();
  handlers = {};
  target = { closest: () => ({ dataset: { drop: 'today' }, querySelectorAll: () => [] }) };
  stubGlobal('window', {
    addEventListener: (name: string, fn: Handler) => (handlers[name] = fn),
    removeEventListener: () => {},
  });
  stubGlobal('document', { elementFromPoint: () => target });
  stubGlobal('requestAnimationFrame', () => 0);
  stubGlobal('cancelAnimationFrame', () => {});
});

afterEach(() => {
  vi.useRealTimers();
  unstubAllGlobals();
});

function press(pointerType: string, onHold?: () => void) {
  const onDrop = vi.fn();
  const { start } = useDrag(onDrop, { current: null }, 'row', onHold);
  start(
    { id: 1 },
    'k',
    'T',
  )({ button: 0, pointerType, clientX: 0, clientY: 0, target: { closest: () => null } } as never);
  return onDrop;
}

describe('useDrag', () => {
  it('drops a mouse drag on the target under the pointer', () => {
    const onDrop = press('mouse');
    handlers.pointermove({ clientX: 0, clientY: 40, cancelable: false });
    handlers.pointerup({});
    expect(onDrop).toHaveBeenCalledTimes(1);
  });

  it('does not drop over nothing', () => {
    const onDrop = press('mouse');
    target = { closest: () => null };
    handlers.pointermove({ clientX: 0, clientY: 40, cancelable: false });
    handlers.pointerup({});
    expect(onDrop).not.toHaveBeenCalled();
  });
});
