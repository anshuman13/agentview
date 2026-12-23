import { expect, it } from 'bun:test';
import { aboutMoney } from './prompt.js';

it('sends only my own money to Finance', () => {
  for (const q of ['What is my net worth?', 'How much did I spend in May?', 'show my savings'])
    expect([q, aboutMoney(q)]).toEqual([q, true]);
  for (const q of ['How much did we spend on seats last month?', 'How much do I owe Kim?'])
    expect([q, aboutMoney(q)]).toEqual([q, false]);
});
