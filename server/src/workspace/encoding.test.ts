import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import type { Encoding } from '../../../shared/protocol.js';
import { readFileWithOriginal, writeFileText } from './files.js';

const TEXT = 'café\r\nnaïve € “quoted”\n';
const SAMPLES: [Encoding, Buffer][] = [
  ['utf8', Buffer.from(TEXT, 'utf8')],
  ['utf8bom', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(TEXT, 'utf8')])],
  ['utf16le', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(TEXT, 'utf16le')])],
  ['utf16be', Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(TEXT, 'utf16le').swap16()])],
  ['windows1252', Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0d, 0x0a, 0x80, 0x93, 0x94, 0x81, 0x9d, 0x0a])],
];

describe('file encodings', () => {
  const cwd = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-enc-')));
  afterAll(() => rmSync(cwd, { recursive: true, force: true }));

  for (const [encoding, bytes] of SAMPLES) {
    it(`reads ${encoding} and writes it back byte for byte`, async () => {
      const file = path.join(cwd, `${encoding}.txt`);
      writeFileSync(file, bytes);
      const read = await readFileWithOriginal(cwd, `${encoding}.txt`);
      expect(read.encoding).toBe(encoding);
      expect(read.content?.charCodeAt(0)).not.toBe(0xfeff);
      if (encoding !== 'windows1252') expect(read.content).toBe(TEXT);
      else expect(read.content).toBe('café\r\n€“”\u0081\u009d\n');
      await writeFileText(cwd, `${encoding}.txt`, read.content ?? '');
      expect(readFileSync(file).equals(bytes)).toBe(true);
    });
  }

  it('reopens and saves with a picked encoding', async () => {
    const file = path.join(cwd, 'latin.txt');
    writeFileSync(file, Buffer.from([0x80, 0xe9]));
    expect((await readFileWithOriginal(cwd, 'latin.txt', 'iso88591')).content).toBe('\u0080é');
    await writeFileText(cwd, 'latin.txt', 'é', { encoding: 'utf8bom' });
    expect([...readFileSync(file)]).toEqual([0xef, 0xbb, 0xbf, 0xc3, 0xa9]);
    await writeFileText(cwd, 'latin.txt', 'é€✓', { encoding: 'iso88591' });
    expect([...readFileSync(file)]).toEqual([0xe9, 0x3f, 0x3f]);
  });
});
