import { describe, expect, it } from 'bun:test';
import cases from '../../../shared/fixtures/cant-undo.json' with { type: 'json' };
import { each } from '../../../shared/testEach.js';
import { cantUndo } from './cantUndo.js';

describe('cantUndo', () => {
  each('follows the shared examples', cases, (c) => {
    const found = cantUndo(c.command);
    expect(found?.parts.map((p) => p.text) ?? []).toEqual(c.parts);
    expect(found?.says).toBe(c.says);
    for (const p of found?.parts ?? []) expect(c.command.slice(p.at, p.at + p.text.length)).toBe(p.text);
    if (c.at) expect(found?.parts.map((p) => p.at)).toEqual(c.at);
  });

  it('reads any text without failing or hanging', () => {
    for (const s of ['$(', '`', '"$(', "'", '\\', '<<', '((', '=(', 'eval ', '> ', 'a | '])
      expect(cantUndo(s.repeat(5000))).toBeUndefined();
  });
});
