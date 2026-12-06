import { describe, expect, it } from 'bun:test';
import { activeOf, type Editor } from './workbenchLogic';

describe('activeOf', () => {
  const cases: [Editor, boolean, string | null, ReturnType<typeof activeOf>][] = [
    ['assistant', true, null, 'assistant'],
    ['browser', true, 'a.ts', 'offline'],
    ['file', true, 'a.ts', 'offline'],
    ['browser', false, null, 'browser'],
    ['agents', false, 'a.ts', 'agents'],
    ['deploy', false, null, 'deploy'],
    ['file', false, 'a.ts', 'file'],
    ['file', false, null, 'empty'],
  ];
  for (const [showing, unreachable, openFile, expected] of cases) {
    it(`${showing}${unreachable ? ' offline' : ''}${openFile ? ' with a file' : ''} is ${expected}`, () =>
      expect(activeOf(showing, unreachable, openFile)).toBe(expected));
  }
});
