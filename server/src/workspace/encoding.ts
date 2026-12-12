import type { Encoding } from '../../../shared/protocol.js';

const BOM8 = Buffer.from([0xef, 0xbb, 0xbf]);
const starts = (b: Buffer, ...bytes: number[]) => bytes.every((x, i) => b[i] === x);

// UTF-8 with BOM and UTF-16 LE/BE by their BOM, else UTF-8 when the bytes decode, else Windows-1252.
export function detectEncoding(b: Buffer): Encoding {
  if (starts(b, 0xef, 0xbb, 0xbf)) return 'utf8bom';
  if (starts(b, 0xff, 0xfe)) return 'utf16le';
  if (starts(b, 0xfe, 0xff)) return 'utf16be';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b);
    return 'utf8';
  } catch {
    return 'windows1252';
  }
}

const swap = (b: Buffer) => {
  const out = Buffer.from(b.subarray(0, b.length - (b.length % 2)));
  return out.swap16();
};

// Windows-1252's 0x80 to 0x9F as WHATWG decodes them (unassigned bytes map to the same C1 code point), so every
// byte round-trips.
const CP1252 = new Map<string, number>();
const cp1252 = new TextDecoder('windows-1252');
for (let i = 0x80; i < 0xa0; i++) CP1252.set(cp1252.decode(Uint8Array.of(i)), i);

export function decodeText(b: Buffer, enc: Encoding): string {
  switch (enc) {
    case 'utf8':
    case 'utf8bom':
      return (starts(b, 0xef, 0xbb, 0xbf) ? b.subarray(3) : b).toString('utf8');
    case 'utf16le':
      return (starts(b, 0xff, 0xfe) ? b.subarray(2) : b).toString('utf16le');
    case 'utf16be':
      return swap(starts(b, 0xfe, 0xff) ? b.subarray(2) : b).toString('utf16le');
    case 'windows1252':
      return cp1252.decode(b);
    case 'iso88591':
      return b.toString('latin1');
  }
}

// Characters the single-byte encodings cannot hold are written as '?'.
export function encodeText(text: string, enc: Encoding): Buffer {
  switch (enc) {
    case 'utf8':
      return Buffer.from(text, 'utf8');
    case 'utf8bom':
      return Buffer.concat([BOM8, Buffer.from(text, 'utf8')]);
    case 'utf16le':
      return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    case 'utf16be':
      return Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()]);
    case 'windows1252':
      return singleByte(text, (ch, c) => CP1252.get(ch) ?? (c < 0x80 || (c >= 0xa0 && c < 0x100) ? c : 0x3f));
    case 'iso88591':
      return singleByte(text, (_, c) => (c > 0xff ? 0x3f : c));
  }
}

function singleByte(text: string, byte: (ch: string, code: number) => number) {
  const out = Buffer.alloc(text.length);
  let n = 0;
  for (const ch of text) out[n++] = byte(ch, ch.codePointAt(0) ?? 0x3f);
  return out.subarray(0, n);
}
