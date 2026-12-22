import { describe, expect, it } from 'bun:test';
import { eachLine } from './exec.js';

describe('exec', () => {
  it('splits lines across chunks and drops one past the cap', async () => {
    const split = async (max: number, ...chunks: string[]) => {
      const bytes = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start: (c) => {
          for (const s of chunks) c.enqueue(bytes.encode(s));
          c.close();
        },
      });
      const got: string[] = [];
      let long = 0;
      await eachLine(
        stream,
        (l) => got.push(l),
        max,
        () => long++,
      );
      return { got, long };
    };
    expect(await split(Infinity, 'a\nb', 'c\n', 'd')).toEqual({ got: ['a', 'bc', 'd'], long: 0 });
    expect(await split(3, 'ab', 'cd', 'e\nx\n')).toEqual({ got: ['e', 'x'], long: 1 });
  });
});
