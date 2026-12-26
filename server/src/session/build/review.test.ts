import { describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatEvent } from '../../../../shared/protocol.js';
import type { AgentSession } from '../session.js';
import { errText } from '../../../../shared/util.js';
import { namesIn } from './changeNames.js';
import { Review, STALE, hunksOf, undoHunk } from './review.js';

type ReviewEvent = Extract<ChatEvent, { kind: 'review' }>;

const before = 'a\nb\nc\nd\ne\n';
const now = 'a\nB\nc\nd\nE\nf\n';

describe('undoHunk', () => {
  it('puts back one hunk and leaves the other', () => {
    expect(undoHunk(before, now, hunksOf(before, now), 0)).toBe('a\nb\nc\nd\nE\nf\n');
  });

  it('returns null when the file was edited since', () => {
    expect(undoHunk(before, 'a\nBB\nc\nd\nE\nf\n', hunksOf(before, now), 0)).toBeNull();
  });

  it('takes identical hunks in order', () => {
    const a = 'x\nQ\nx\nQ\nx\n';
    const b = 'x\nZ\nx\nZ\nx\n';
    expect(undoHunk(a, b, hunksOf(a, b), 1)).toBe('x\nZ\nx\nQ\nx\n');
  });
});

describe('Review undo of a created file', () => {
  const run = async (edit: boolean) => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), 'review-'));
    const events: ReviewEvent[] = [];
    const s = {
      cwd,
      codeDir: cwd,
      state: { session: { review: true } },
      pushEvent: (e: ReviewEvent) => events.push(e),
      eventById: (id: string) => events.find((e) => e.id === id),
      emit: () => undefined,
    } as unknown as AgentSession;
    const review = new Review(s);
    review.capture(path.join(cwd, 'new.txt'));
    writeFileSync(path.join(cwd, 'new.txt'), 'x');
    review.finish();
    if (edit) writeFileSync(path.join(cwd, 'new.txt'), 'x and more');
    const said = await review.act(events[0].id, 'undo', 'new.txt').catch(errText);
    return { gone: !existsSync(path.join(cwd, 'new.txt')), said };
  };

  it('keeps a file written to since', async () => {
    expect(await run(true)).toEqual({ gone: false, said: STALE });
  });
});

describe('Review of a large change', () => {
  it('sends a file with over 400 changed lines without hunks, to keep only', () => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), 'review-'));
    const events: ReviewEvent[] = [];
    const s = {
      cwd,
      codeDir: cwd,
      state: { session: { review: true } },
      pushEvent: (e: ReviewEvent) => events.push(e),
    } as unknown as AgentSession;
    const review = new Review(s);
    writeFileSync(path.join(cwd, 'big.txt'), 'a\n');
    review.capture(path.join(cwd, 'big.txt'));
    writeFileSync(path.join(cwd, 'big.txt'), Array.from({ length: 500 }, (_, i) => `line ${i}`).join('\n'));
    review.finish();
    expect(events[0].files).toEqual([{ path: 'big.txt', hunks: [], binary: true, large: true }]);
  });
});

describe('namesIn', () => {
  it('reads one name a line and leaves out what is not one', () => {
    const answer = `Here you go\n1: Round in one place\n2. "Show whole numbers".\n3: ${'x'.repeat(80)}\n`;
    expect([...namesIn(answer)]).toEqual([
      [1, 'Round in one place'],
      [2, 'Show whole numbers'],
    ]);
  });
});
