// A drawing of a screen (an HTML file in .mekk/designs) as a picture, laid out as Mekk shows it (design/camera.rs).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DesignApp, DesignState, DesignTheme } from '../../shared/build/design';
import { run } from './processes';
import { CACHE } from './state';

export type Look = { device: DesignApp; state: DesignState; theme: DesignTheme };
type Size = { width: number; height: number };
type Render = (html: string, size: Size, out: string) => Promise<unknown>;

// As device_size in desktop/app/src/design/preview.rs.
const SIZES: Record<DesignApp, Size> = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

const GUARD = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">`;

// The first html tag wins, so its state and theme hold over the file's own (sketch_doc in sketches/rules.rs).
export function dressed(html: string, { state, theme }: Look): string {
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? '';
  const head = `<html data-theme="${theme}" data-state="${state}"><head>${GUARD}</head>`;
  return doctype + head + html.slice(doctype.length);
}

// A web page as a PNG, from macOS's own web view.
export async function webPicture(html: string, { width, height }: Size, out: string) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentview-page-'));
  try {
    const page = path.join(dir, 'page.html');
    writeFileSync(page, html);
    const script = path.join(import.meta.dir, 'picture.jxa.js');
    await run(['osascript', '-l', 'JavaScript', script, page, String(width), String(height), out], 30);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The picture's path. It is made once for each content, state, theme and device, for all worktrees.
export async function drawn(
  html: string,
  look: Look,
  render: Render = webPicture,
  dir = path.join(CACHE, 'drawings'),
): Promise<string> {
  const key = [look.device, look.state, look.theme, html].join('\0');
  const file = path.join(dir, `${createHash('sha256').update(key).digest('hex')}.png`);
  if (existsSync(file)) return file;
  mkdirSync(dir, { recursive: true });
  // Whole or not at all, or a call that is cut off would leave half a picture for good.
  const part = `${file}.${process.pid}`;
  await render(dressed(html, look), SIZES[look.device], part);
  renameSync(part, file);
  return file;
}

// The app a drawing was made for, from the list of screens beside it, or nothing when that does not say.
export function deviceOf(file: string): DesignApp | undefined {
  const list = path.join(path.dirname(file), 'state.json');
  if (!existsSync(list)) return undefined;
  const id = path.basename(file).replace(/(\.v\d+)?\.html$/, '');
  const { list: said } = JSON.parse(readFileSync(list, 'utf8'));
  return said?.screens?.find((s: { id: string; app: DesignApp }) => s.id === id)?.app;
}
