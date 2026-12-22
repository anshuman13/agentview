import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cases from '../shared/fixtures/sketch-doc.json';

// The desktop app's script for clicks on a design (pins.js) in a real web view, behind the head that `sketch_doc` puts
// before every design. The Rust test of sketch-doc.json holds that head to the fixture.
const HEAD = /^.*?<\/head>/.exec(cases[0].doc)?.[0] ?? '';
const SCRIPT = path.join(import.meta.dir, '../desktop/app/src/design/pins.js');
const dir = mkdtempSync(path.join(os.tmpdir(), 'pins-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Seen = { ran: string | null; spot: string; href: string };
type Got = { spot: { x: number; y: number; under: string }[]; page: Seen[] };

function click(html: string, x: number, y: number): Got {
  const file = path.join(dir, 'page.html');
  writeFileSync(file, html);
  const args = ['-l', 'JavaScript', path.join(import.meta.dir, 'pins.jxa.js'), SCRIPT, file, String(x), String(y)];
  const run = Bun.spawnSync(['osascript', ...args], { timeout: 30_000 });
  if (run.exitCode) throw new Error(run.stderr.toString());
  return JSON.parse(run.stdout.toString());
}

// 400 by 300 points are on show of a page 600 high.
const DESIGN = `<html data-state="filled"><style>body { margin: 0; height: 600px } a, button { display: block; width: 200px; height: 60px }</style>
<script>window.ran = 'its script'</script>
<img hidden src="data:," onerror="window.ran = 'its image'">
<a href="https://example.com/" onclick="window.ran = 'its link'"><b>Save</b>
  <i>all</i></a>
<button aria-label="Close" onclick="window.ran = 'its button'"><svg width="100%" height="100%"><rect width="200" height="60"/></svg></button></html>`;

describe.if(process.platform === 'darwin')('a click on a design', () => {
  test('gives its spot and the text there, and runs nothing of the design', () => {
    const got = click(HEAD + DESIGN, 100, 30);
    expect(got.spot).toEqual([{ x: 25, y: 5, under: 'Save all' }]);
    const quiet = { ran: null, spot: 'undefined', href: 'about:blank' };
    expect(got.page).toEqual([quiet, quiet]);
    // Without the head the same design does run its script.
    expect(click(DESIGN, 100, 30).page[0].ran).not.toBeNull();
  });

  test('names an icon by the button around it, and the empty page by nothing', () => {
    expect(click(HEAD + DESIGN, 100, 90).spot).toEqual([{ x: 25, y: 15, under: 'Close' }]);
    expect(click(HEAD + DESIGN, 300, 240).spot).toEqual([{ x: 75, y: 40, under: '' }]);
  });
});
