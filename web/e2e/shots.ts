import { expect, type Page, type TestInfo } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('./shots/', import.meta.url));

// Opens the screen and captures it in light and dark to e2e/shots/<engine>/<name>-<scheme>.png.
export async function shoot(page: Page, info: TestInfo, name: string, open: (p: Page) => Promise<void>) {
  const engine = info.project.name === 'webkit' ? 'webkit' : 'chrome';
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await open(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
    await page.screenshot({ path: `${DIR}${engine}/${name}-${scheme}.png`, animations: 'disabled', caret: 'hide' });
  }
}
