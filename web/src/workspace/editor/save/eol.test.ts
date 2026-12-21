import { describe, expect, test } from 'bun:test';
import { diskText, eolChanged, eolOf, pickEol, readEol } from './eol';

describe('line endings on save', () => {
  test('a CRLF buffer saved after an edit keeps CRLF', () => {
    const text = readEol('crlf.ts', 'a\r\nb\r\n');
    expect(text).toBe('a\nb\n');
    expect(diskText('crlf.ts', `${text}c\n`)).toBe('a\r\nb\r\nc\r\n');
  });
  test('a picked EOL marks the file changed until it is written', () => {
    readEol('pick.ts', 'a\n');
    pickEol('pick.ts', 'CRLF');
    expect(eolChanged('pick.ts')).toBe(true);
    expect(diskText('pick.ts', 'a\n')).toBe('a\r\n');
    expect(eolChanged('pick.ts')).toBe(false);
    expect(eolOf('pick.ts')).toBe('CRLF');
  });
});
