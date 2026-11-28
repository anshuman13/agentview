import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { IB_READ_TOOLS, parseActivityStatement, parseAmount, parseIbSync } from './finance';

const fx = JSON.parse(readFileSync(new URL('./fixtures/finance.json', import.meta.url), 'utf8'));

describe('finance', () => {
  for (const c of fx.parseAmount) it(`parseAmount: ${c.text}`, () => expect(parseAmount(c.text)).toBe(c.expected));
  for (const c of fx.parseActivityStatement) it(`parseActivityStatement: ${c.name}`, () => {
    const text = (c.bom ? '﻿' : '') + c.lines.join(c.crlf ? '\r\n' : '\n');
    expect(parseActivityStatement(text, c.source)).toEqual(c.expected);
  });
  for (const c of fx.parseIbSync) it(`parseIbSync: ${c.name}`, () => expect(parseIbSync(c.text, c.accountId, c.day)).toEqual(c.expected));
  it('IB_READ_TOOLS holds only read tools', () => expect(IB_READ_TOOLS.every((t) => /^(get|search)_/.test(t))).toBe(true));
});
