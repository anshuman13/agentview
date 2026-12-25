import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deviceOf, drawn, dressed, type Look } from './drawing';

const dir = mkdtempSync(path.join(os.tmpdir(), 'drawing-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const LOOK: Look = { device: 'desktop', state: 'filled', theme: 'light' };

test('a drawing is rendered again only when it, its state, its theme or its device changed', async () => {
  let renders = 0;
  const take = (html: string, look: Partial<Look> = {}) =>
    drawn(
      html,
      { ...LOOK, ...look },
      async (_, __, out) => {
        renders++;
        writeFileSync(out, 'png');
      },
      dir,
    );
  const first = await take('<p>one</p>');
  expect(await take('<p>one</p>')).toBe(first);
  expect(renders).toBe(1);
  const others = [
    await take('<p>two</p>'),
    await take('<p>one</p>', { state: 'empty' }),
    await take('<p>one</p>', { theme: 'dark' }),
    await take('<p>one</p>', { device: 'phone' }),
  ];
  expect(new Set([first, ...others]).size).toBe(5);
  expect(renders).toBe(5);
});

test('a render that failed is tried again', async () => {
  const broken = drawn('<p>x</p>', LOOK, () => Promise.reject(new Error('no web view')), dir);
  await expect(broken).rejects.toThrow('no web view');
  let renders = 0;
  await drawn('<p>x</p>', LOOK, async (_, __, out) => writeFileSync(out, String(++renders)), dir);
  expect(renders).toBe(1);
});

test('the state and theme asked for stand before the drawing’s own', () => {
  const page = dressed('<!doctype html><html data-state="filled">', { ...LOOK, state: 'empty', theme: 'dark' });
  expect(page).toStartWith('<!doctype html><html data-theme="dark" data-state="empty"><head>');
});

test('the list beside a drawing says which app it is for', () => {
  writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ list: { screens: [{ id: 'pay', app: 'phone' }] } }));
  expect(deviceOf(path.join(dir, 'pay.v2.html'))).toBe('phone');
  expect(deviceOf(path.join(dir, 'other.v1.html'))).toBeUndefined();
});
