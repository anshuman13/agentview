import { expect, it } from 'bun:test';
import { chatCrons } from './crons';

const now = new Date(2026, 11, 22, 14, 3).getTime();
const at = (h: number, m: number) => new Date(2026, 11, 22, h, m).getTime();

it('lists every timer of every chat with its next run', () => {
  const chats = [
    { id: 'a', crons: [{ schedule: '*/5 * * * *', prompt: 'Check the build\nand say so', recurring: true }] },
    { id: 'b', crons: [] },
    { id: 'c', crons: [{ schedule: '20 14 22 12 *', prompt: '<<autonomous-loop>>', recurring: false }] },
  ];
  expect(chatCrons(chats, now)).toEqual([
    { chat: 'a', text: 'Check the build', repeats: true, next: at(14, 5) },
    { chat: 'c', text: 'Continues its work', repeats: false, next: at(14, 20) },
  ]);
});

it('leaves out a timer that has gone off and keeps one it cannot read', () => {
  const crons = [
    { schedule: '0 14 22 12 *', prompt: 'gone off', recurring: false },
    { schedule: 'soon', prompt: 'x'.repeat(300), recurring: true },
  ];
  const rows = chatCrons([{ id: 'a', crons }], now);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toEqual({ chat: 'a', text: `${'x'.repeat(199)}…`, repeats: true });
});
