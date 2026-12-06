import { describe, expect, test } from 'bun:test';
import { fitPanes, sidebarFits } from './useResize';

const l = { bar: 48, sideMin: 200, sideMax: 640, chatMin: 360, pageMin: 360, pageFit: 440 };
const pref = { side: 300, chat: 480 };
const all = { side: true, chat: true };
const page = (win: number, w: { side: number; chat: number }, open = all) =>
  win - l.bar - (open.side ? w.side : 0) - (open.chat ? w.chat : 0);

describe('fitPanes', () => {
  test('a wide window keeps the saved widths', () => {
    expect(fitPanes(1440, pref, all, l)).toEqual(pref);
  });
  test('the chat shrinks to its minimum first, then the sidebar, so the page keeps --page-fit', () => {
    const w = fitPanes(1100, pref, all, l);
    expect(w).toEqual({ side: 252, chat: 360 });
    expect(page(1100, w)).toBe(440);
  });
  test('at 900 the sidebar no longer fits and folds; the page gets the rest', () => {
    expect(sidebarFits(900, true, l)).toBe(false);
    const w = fitPanes(900, pref, { side: false, chat: true }, l);
    expect(w.chat).toBe(360);
    expect(page(900, w, { side: false, chat: true })).toBe(492);
  });
  test('the sidebar fits down to the window where the page would drop under --page-min', () => {
    expect(sidebarFits(968, true, l)).toBe(true);
    expect(sidebarFits(967, true, l)).toBe(false);
    expect(sidebarFits(900, false, l)).toBe(true);
    expect(sidebarFits(699, false, l)).toBe(false);
  });
  test('never shows a pane under its minimum', () => {
    expect(fitPanes(820, pref, all, l)).toEqual({ side: 200, chat: 360 });
    expect(fitPanes(1440, { side: 50, chat: 50 }, all, l)).toEqual({ side: 200, chat: 360 });
  });
  test('without the chat beside it the sidebar shrinks only for the page', () => {
    expect(fitPanes(1100, { side: 640, chat: 480 }, { side: true, chat: false }, l).side).toBe(1100 - 48 - 440);
  });
});
