import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cases from '../shared/fixtures/sketch-doc.json';

// The desktop app's script for clicks on a design (pins.js) in a real web view, behind the head that `sketch_doc` puts
// before every design. The Rust test of sketch-doc.json holds that head to the fixture.
const HEAD = /^.*?<\/head>/.exec(cases[0].doc)?.[0] ?? '';
const SCRIPT = path.join(import.meta.dir, '../desktop/app/src/design/pins.js');
// Each click starts a web view, which is slow on a busy Mac.
setDefaultTimeout(30_000);
const dir = mkdtempSync(path.join(os.tmpdir(), 'pins-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Seen = { ran: string | null; chosen: string; width: number; spot: string; href: string };
type Got = { spot: { x: number; y: number; under: string; view: string }[]; page: Seen[]; colours?: number[][] };

function click(html: string, x: number, y: number, pins = ''): Got {
  const file = path.join(dir, 'page.html');
  writeFileSync(file, html);
  const args = [
    '-l',
    'JavaScript',
    path.join(import.meta.dir, 'pins.jxa.js'),
    SCRIPT,
    file,
    String(x),
    String(y),
    pins,
  ];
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
    expect(got.spot).toEqual([{ x: 25, y: 5, under: 'Save all', view: '' }]);
    const quiet = { ran: null, chosen: '', width: 400, spot: 'undefined', href: 'about:blank' };
    expect(got.page).toEqual([quiet, quiet]);
    // Without the head the same design does run its script.
    expect(click(DESIGN, 100, 30).page[0].ran).not.toBeNull();
  });

  test('names an icon by the button around it, and the empty page by nothing', () => {
    expect(click(HEAD + DESIGN, 100, 90).spot).toEqual([{ x: 25, y: 15, under: 'Close', view: '' }]);
    expect(click(HEAD + DESIGN, 300, 240).spot).toEqual([{ x: 75, y: 40, under: '', view: '' }]);
  });

  test('draws the pins over the page, which stay out of the way of a click and of its size', () => {
    // The page's own rules for every element do not reach a pin, and one on the edge does not make the page wider.
    const page = `${HEAD + DESIGN}<style>div { display: none; background: red }</style>`;
    const pins = JSON.stringify([
      { n: 1, x: 25, y: 25 },
      { n: 2, x: 100, y: 5 },
    ]);
    const got = click(page, 100, 150, `showPins(${pins}, {"size":22,"back":"#1e64c8","text":"#ffffff"})`);
    // The display's profile shifts a colour, so only: blue in the pin, white beside it.
    const [[red, , blue], beside] = got.colours ?? [];
    expect(blue - red).toBeGreaterThan(100);
    expect(beside).toEqual([255, 255, 255]);
    expect(got.spot).toEqual([{ x: 25, y: 25, under: '', view: '' }]);
    expect(got.page[1].width).toBe(400);
  });

  // Two steps, one at a time, chosen by labels at the top. The step itself is a label too, as a frame that opens is.
  const STEPS = `<style>body { margin: 0; height: 600px } input { position: absolute; opacity: 0 } label { display: block; height: 60px }
#b:checked ~ .b { background: #eee }</style><input type="radio" name="s" id="a" checked><input type="radio" name="s" id="b">
<label for="a">One</label><label for="b">Two</label><label class="b" for="b" style="height: 180px">Step two</label>`;

  test('works a choice of the design instead of a note', () => {
    const got = click(HEAD + STEPS, 100, 90);
    expect(got.page.map((p) => p.chosen)).toEqual(['a', 'b']);
    expect(got.spot).toEqual([]);
  });

  test('pins a note on the step that is chosen, and shows it only there', () => {
    const pin = (view: string) =>
      `document.getElementById('b').click(); showPins([{"n":1,"x":25,"y":25,"view":"${view}"}], {"size":22,"back":"#1e64c8","text":"#ffffff"})`;
    const got = click(HEAD + STEPS, 100, 210, pin('b'));
    expect(got.spot).toEqual([{ x: 25, y: 35, under: 'Step two', view: 'b' }]);
    const blue = ([red, , blue]: number[] = []) => blue - red;
    expect(blue(got.colours?.[0])).toBeGreaterThan(100);
    expect(blue(click(HEAD + STEPS, 100, 210, pin('')).colours?.[0])).toBeLessThan(20);
  });
});
