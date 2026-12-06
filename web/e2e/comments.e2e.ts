import { expect, test, type Page } from './test';
import { screens } from './screens';

// A diff line comment from the keyboard (docs/features/keyboard.md): Tab into the read-only diff, move to a line, ⌥Enter
// opens the comment box on that line with its name, Enter stages it, Esc closes it, and focus goes back to the diff.

async function tabInto(page: Page, content: string) {
  for (let i = 0; i < 60; i++) {
    if (await page.locator(content).evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${content}`);
}

for (const [name, content] of [
  ['unified', '.cd-pane .cm-content'],
  ['split', '.cd-pane .cm-merge-b .cm-content'],
] as const) {
  test(`comment on a diff line from the keyboard, ${name}`, async ({ page }) => {
    await screens[name === 'split' ? 'code-split' : 'code'](page);
    await page.locator('.cd-pane').evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await tabInto(page, content);
    await page.keyboard.press('Control+Home');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    const line = await page
      .locator(content)
      .evaluate(() => getSelection()?.anchorNode?.parentElement?.closest('.cm-line')?.textContent ?? '');
    expect(line).toContain('ttl = 3600');

    await page.keyboard.press('Alt+Enter');
    const box = page.getByRole('textbox', { name: 'Comment on line 5' });
    await expect(box).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(box).toBeHidden();
    await expect(page.locator(content)).toBeFocused();

    await page.keyboard.press('Alt+Enter');
    await expect(box).toBeFocused();
    const staged = page.evaluate(
      () =>
        new Promise<unknown>((r) =>
          window.addEventListener('agentview:comment', (e) => r((e as CustomEvent).detail), { once: true }),
        ),
    );
    await page.keyboard.type('Keep the old ttl');
    await page.keyboard.press('Enter');
    expect(await staged).toMatchObject({ line: 5, code: '  const ttl = 3600;', text: 'Keep the old ttl' });
    await expect(page.locator('.cd-comment.staged')).toContainText('Keep the old ttl');
    await expect(page.locator(content)).toBeFocused();
  });
}
