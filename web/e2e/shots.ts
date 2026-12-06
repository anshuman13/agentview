import { expect, type Locator, type Page, type TestInfo } from './test';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('./shots/', import.meta.url));

// An interactive state shot after the screen opens: hover a target, press it (mouse down, not released) or open it (click).
export type State = {
  name: string;
  hover?: (p: Page) => Locator;
  press?: (p: Page) => Locator;
  open?: (p: Page) => Locator;
};

async function settle(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
}

async function enter(page: Page, state: State) {
  const target = (state.hover ?? state.press ?? state.open)!(page);
  await target.scrollIntoViewIfNeeded();
  if (state.open) return target.click();
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  if (state.press) await page.mouse.down();
}

// Opens the screen and captures it in light and dark to e2e/shots/<engine>/<name>-<scheme>.png, then each state to
// <name>-<state>-<scheme>.png.
export async function shoot(
  page: Page,
  info: TestInfo,
  name: string,
  open: (p: Page) => Promise<void>,
  states: State[] = [],
) {
  const engine = info.project.name === 'webkit' ? 'webkit' : 'chrome';
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    for (const state of [null, ...states]) {
      await open(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
      if (state) await enter(page, state);
      await settle(page);
      const file = state ? `${name}-${state.name}-${scheme}` : `${name}-${scheme}`;
      await page.screenshot({ path: `${DIR}${engine}/${file}.png`, animations: 'disabled', caret: 'hide' });
      if (state?.press) await page.mouse.up();
    }
  }
}
