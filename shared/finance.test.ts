import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { parseActivityStatement, parseAmount } from './finance';

const fx = JSON.parse(readFileSync(new URL('./fixtures/finance.json', import.meta.url), 'utf8'));

describe('finance', () => {
  for (const c of fx.parseAmount) it(`parseAmount: ${c.text}`, () => expect(parseAmount(c.text)).toBe(c.expected));
  for (const c of fx.parseActivityStatement) it(`parseActivityStatement: ${c.name}`, () => {
    const text = (c.bom ? '﻿' : '') + c.lines.join(c.crlf ? '\r\n' : '\n');
    expect(parseActivityStatement(text, c.source)).toEqual(c.expected);
  });
});
