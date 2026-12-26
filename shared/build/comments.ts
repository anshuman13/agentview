import type { ChatRun, SpecComment } from '../protocol.js';
import { APPROVE } from './build.js';

const QUOTE_MAX = 80;

// Why Build all waits: so many comments, or notes on a drawing, are not sent. The phone says the same (unsentWait).
export const unsentWait = (n: number, word = 'comment') =>
  n ? `Build all waits until your ${n === 1 ? `${word} is` : `${word}s are`} sent or removed` : undefined;

// The same for a build whose spec waits for Build all.
export const specWaits = ({ why, comments }: Pick<ChatRun, 'why' | 'comments'>) =>
  why === APPROVE ? unsentWait(comments?.length ?? 0) : undefined;

function quote(paragraph: string) {
  const flat = paragraph.replace(/\s+/g, ' ').trim();
  return `> ${flat.length > QUOTE_MAX ? `${flat.slice(0, QUOTE_MAX).trimEnd()}…` : flat}`;
}

// One message with every comment under the words it is about.
export const commentsText = (comments: SpecComment[], on: string) =>
  `Comments on ${on}:\n\n${comments.map((c) => `${quote(c.about)}\n${c.text}`).join('\n\n')}`;
