// Compare: puts the drawing of a screen beside what each app shows now, in light and dark, on a sheet for each app.
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  DESIGN_STATES,
  DESIGN_THEMES,
  designMeta,
  type DesignState,
  type DesignTheme,
} from '../../shared/build/design';
import { deviceOf, drawn, webPicture } from './drawing';
import { type Driven, driven, rest } from './drive';
import { adb, serialOf } from './emulator';
import { macBridge } from './mac';
import { isAlive } from './processes';
import { type Launched, load } from './state';
import type { App } from './steps';
import { Usage } from './usage';

export const USAGE = `usage: apps.ts compare [<drawing.html>] [--mac <drawing.html>] [--phone <drawing.html>] [--state ${DESIGN_STATES.join('|')}]
  puts the drawing beside the screen that shows, in light and dark: one drawing for each app that runs, or each app's own
  --state is the state of the drawing (filled), and drive brings the app to the same one first`;

type Drawing = { file: string; html: string; apps: App[] };
type Cell = { label: string; file: string };
const APPS = ['mac', 'phone'] as const;

function options(args: string[]) {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { mac: { type: 'string' }, phone: { type: 'string' }, state: { type: 'string', default: 'filled' } },
    });
    const own = values.mac ?? values.phone;
    if (positionals.length > 1 || (positionals.length && own)) throw new Error('one drawing, or one for each app');
    if (!positionals.length && !own) throw new Error('no drawing');
    const state = DESIGN_STATES.find((s) => s === values.state);
    if (!state) throw new Error(`no state ${values.state}`);
    return { both: positionals[0], mac: values.mac, phone: values.phone, state };
  } catch (e) {
    throw new Usage((e as Error).message);
  }
}

// Each drawing once, with the apps it is compared with.
function drawings(o: ReturnType<typeof options>, launched: Launched): Drawing[] {
  const found = new Map<string, Drawing>();
  for (const app of APPS) {
    const named = o[app] ?? (launched[app] && o.both);
    if (!named) continue;
    const file = path.resolve(named);
    if (!existsSync(file)) throw new Error(`no drawing ${file}`);
    const drawing = found.get(file) ?? { file, html: readFileSync(file, 'utf8'), apps: [] };
    if (!designMeta(drawing.html).states.includes(o.state)) throw new Error(`${file} has no state ${o.state}`);
    drawing.apps.push(app);
    found.set(file, drawing);
  }
  if (!found.size) throw new Error('no app runs, start them with: bun scripts/apps.ts launch');
  return [...found.values()];
}

const themeOf = async (on: Driven) => {
  if (on.app === 'phone') return on.bridge('theme');
  return JSON.parse(await on.bridge('state')).dark ? 'dark' : 'light';
};

async function shoot(on: Driven, launched: Launched, file: string) {
  if (on.app === 'mac') return on.bridge('shot', file);
  if (!launched.emulator) throw new Error('no emulator runs');
  const serial = serialOf(launched.emulator.port);
  const there = '/data/local/tmp/compare.png';
  await adb(serial, ['shell', 'screencap', '-p', there]);
  await adb(serial, ['pull', there, file]);
  return adb(serial, ['shell', 'rm', there]);
}

// The app's pictures in both themes, and what its screen still waited for. Its own theme is back afterwards.
async function shots(on: Driven, launched: Launched, dir: string) {
  const files = {} as Record<DesignTheme, string>;
  const unrest = new Set<string>();
  const before = await themeOf(on);
  try {
    for (const theme of DESIGN_THEMES) {
      files[theme] = path.join(dir, `${on.app}-${theme}.png`);
      await on.bridge('theme', theme);
      const waits = await rest(on, false);
      if (waits) unrest.add(`${on.app}: not at rest: ${waits}`);
      await shoot(on, launched, files[theme]);
    }
  } finally {
    await on.bridge('theme', before);
  }
  return { files, unrest: [...unrest] };
}

// A PNG has its width and height at a fixed place.
function heightAt(width: number, png: Buffer): number {
  return Math.round((png.readUInt32BE(20) * width) / png.readUInt32BE(16));
}

const escaped = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

// The sheet without the Mac app: the same grid as a web page.
async function webSheet(cells: Cell[], columns: number, width: number, out: string) {
  const [gap, label] = [16, 40];
  const pictures = cells.map((c) => ({ ...c, png: readFileSync(c.file) }));
  const row = Math.max(...pictures.map((p) => heightAt(width, p.png))) + label;
  const figures = pictures.map(
    (p) =>
      `<div><p>${escaped(p.label)}</p><img width="${width}" src="data:image/png;base64,${p.png.toString('base64')}"></div>`,
  );
  const css = `body{margin:0;padding:${gap}px;background:#787878;color:#fff;font:20px sans-serif;display:grid;gap:${gap}px;grid-template-columns:repeat(${columns},${width}px);grid-auto-rows:${row}px}p{margin:0;height:${label}px;line-height:${label}px}img{display:block}`;
  const size = {
    width: columns * (width + gap) + gap,
    height: Math.ceil(cells.length / columns) * (row + gap) + gap,
  };
  await webPicture(`<!doctype html><meta charset="utf-8"><style>${css}</style>${figures.join('')}`, size, out);
}

async function sheet(launched: Launched, app: App, cells: Cell[], out: string) {
  const columns = cells.length / DESIGN_THEMES.length;
  // A phone's picture is more than twice as high as wide.
  const width = app === 'phone' ? 700 : 1400;
  const { mac } = launched;
  if (!mac || !isAlive(mac)) return webSheet(cells, columns, width, out);
  const lines = cells.map((c) => `${c.label}\t${c.file}`);
  return macBridge(mac.bridge, 'sheet', [out, `${columns} ${width}`, ...lines].join('\n'));
}

function pictures({ html, file, apps }: Drawing, state: DesignState): Promise<Cell[]> {
  const device = deviceOf(file) ?? (apps.includes('mac') ? 'desktop' : 'phone');
  const name = path.basename(file, '.html');
  const take = async (theme: DesignTheme) => ({
    label: `${name}, ${state}, ${theme}`,
    file: await drawn(html, { device, state, theme }),
  });
  return Promise.all(DESIGN_THEMES.map(take));
}

export async function compareWord(args: string[]): Promise<string> {
  const asked = options(args);
  const launched = load();
  const all = drawings(asked, launched);
  const apps = all.flatMap((d) => d.apps.map((app) => driven(launched, app)));
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentview-compare-'));
  const [drawnOnes, taken] = await Promise.all([
    Promise.all(all.map((d) => pictures(d, asked.state))),
    Promise.all(apps.map(async (on) => ({ app: on.app, ...(await shots(on, launched, dir)) }))),
  ]);
  const lines: string[] = [];
  for (const { app, files, unrest } of taken) {
    const drawing = drawnOnes[all.findIndex((d) => d.apps.includes(app))];
    // A row for each theme: the drawing, then the app.
    const cells = DESIGN_THEMES.flatMap((theme, i) => [
      drawing[i],
      { label: `${app} app, ${theme}`, file: files[theme] },
    ]);
    const out = path.join(dir, `${app}-sheet.png`);
    await sheet(launched, app, cells, out);
    lines.push(`${app} sheet ${out}`, ...cells.map((c) => `${c.label}: ${c.file}`), ...unrest);
  }
  return lines.join('\n');
}
