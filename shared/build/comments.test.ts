import { expect, test } from 'bun:test';
import cases from '../fixtures/plan-comments.json';
import { commentsText, unsentWait } from './comments.js';

test('the phone and the server write the same message', () => {
  const c = cases.feedback[0];
  const comments = c.paragraphs.flatMap((about, i) => {
    const text = (c.notes as Record<string, string>)[i]?.trim();
    return text ? [{ about, text }] : [];
  });
  expect(commentsText(comments, 'the plan')).toBe(c.expected);
});

test('says what Build all waits for', () => {
  for (const c of cases.unsent) expect(unsentWait(c.n, c.word) ?? '').toBe(c.expected);
});
