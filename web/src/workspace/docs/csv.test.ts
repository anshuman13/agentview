import { describe, expect, test } from 'bun:test';
import { parseCsv, sniffDelimiter } from './csv';

describe('csv', () => {
  test('parses quotes, escaped quotes, newlines in fields and CRLF', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\n"two\nlines",3\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['two\nlines', '3'],
    ]);
  });

  test('sniffs the delimiter from the first line', () => {
    expect(sniffDelimiter('a;b;"c,d"\n1;2;3')).toBe(';');
    expect(sniffDelimiter('a\tb\n')).toBe('\t');
    expect(sniffDelimiter('a,b')).toBe(',');
    expect(sniffDelimiter('a,b', 'x.tsv')).toBe('\t');
  });
});
