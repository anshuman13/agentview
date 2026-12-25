import { expect, test } from 'bun:test';
import { type App, parseSteps } from './steps';

const bodies = (app: App, line: string) =>
  parseSteps(app, line).map(({ act }) => (act.kind === 'bridge' ? `${act.word} ${act.body}`.trim() : act));

test('steps are parted by ; outside a quoted text', () => {
  const texts = parseSteps('phone', `click "One; two"; type it's fine; ; type 'that; is'; back`).map((s) => s.text);
  expect(texts).toEqual(['click "One; two"', "type it's fine", "type 'that; is'", 'back']);
});

test('each app gets a step in the words of its own bridge', () => {
  const line = 'click Fix the bug; click 12 340; type  a  "b"; key Enter Backspace; scroll 300; back';
  const same = ['click "Fix the bug"', 'click 12 340', 'keys text a  "b"', 'keys Enter\nBackspace'];
  expect(bodies('phone', line)).toEqual([...same, 'scroll 300', 'back']);
  expect(bodies('mac', line)).toEqual([...same, 'scroll 720 450 300', 'click back']);
  expect(bodies('mac', 'click "Turn right" right; click right; click back')).toEqual([
    'click "Turn right" right',
    'click "right"',
    'click "back"',
  ]);
  expect(bodies('phone', 'hold Allow; hold 5 6; swipe left "A row"')).toEqual([
    'click "Allow" long',
    'click 5 6 long',
    'swipe left "A row"',
  ]);
  expect(bodies('phone', 'state build working; lose; restore; restart')).toEqual([
    { kind: 'state', state: 'build working' },
    { kind: 'lose' },
    { kind: 'restore' },
    { kind: 'restart' },
  ]);
});

test('a step that cannot be read is said with its app', () => {
  expect(() => parseSteps('mac', 'back; press Enter')).toThrow('mac, "press Enter": no step press');
  expect(() => parseSteps('mac', 'hold Allow')).toThrow('no long press');
  expect(() => parseSteps('mac', 'swipe left')).toThrow('needs back, forward');
  expect(() => parseSteps('phone', 'scroll down')).toThrow('needs dy');
  expect(() => parseSteps('phone', 'click')).toThrow('needs a text or x y');
  expect(() => parseSteps('phone', 'constructor')).toThrow('no step constructor');
});
