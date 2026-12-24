import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const design = path.join(import.meta.dir, '../desktop/app/src/design');

// zoom.js in a real web view of 400 by 300 points, on a design of 800 by 600 that is fitted to it and does not scroll.
describe.if(process.platform === 'darwin')('a design that is shown larger', () => {
  test('zooms about the middle or the pointer, and a drag moves it without a click', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'zoom-'));
    const page = path.join(dir, 'page.html');
    writeFileSync(page, '<style>body { margin: 0; overflow: hidden; width: 800px; height: 600px }</style>');
    const args = ['-l', 'JavaScript', path.join(import.meta.dir, 'zoom.jxa.js')];
    const files = [path.join(design, 'zoom.js'), path.join(design, 'pins.js'), page];
    const run = Bun.spawnSync(['osascript', ...args, ...files], { timeout: 30_000 });
    rmSync(dir, { recursive: true, force: true });
    expect(run.stderr.toString()).toBe('');
    const { at, spots } = JSON.parse(run.stdout.toString()) as { at: number[][]; spots: { x: number; y: number }[] };
    expect(at).toEqual([
      // Twice as large: half the page shows, from the middle.
      [200, 150, 400, 300],
      // The page went along with a drag of 50 to the left and 30 up.
      [250, 180, 400, 300],
      // The right top corner stayed where it was, under the pointer.
      [400, 180, 250, 187],
      // Never smaller than the view.
      [0, 0, 800, 600],
    ]);
    // Only the click without a drag, at 100, 100 of the view.
    expect(spots.map((s) => [s.x, s.y])).toEqual([[43.8, 46.7]]);
  });
});
