import { expect, test } from './test';

// DESK-12: with no server behind the window, a panel says so within 10 s instead of a full shell with a spinner, and
// it goes away once the event stream answers again.
// The 5 s wait runs on the fake clock, fast-forwarded once the shell has mounted.
test('shows the no-server panel while the stream is down and hides it when it is back', async ({ page }) => {
  await page.clock.install();
  await page.route('**/api/events*', (r) => r.abort('connectionrefused'));
  await page.goto('/');
  await page.locator('.statusbar').waitFor();
  await page.clock.fastForward(6000);
  const panel = page.getByText('The AgentView server is not running');
  await expect(panel).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/menu bar app starts it/)).toBeVisible();

  await page.unroute('**/api/events*');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(panel).toBeHidden({ timeout: 10_000 });
});

// DESK-12 second slice: in the desktop window with the server on this Mac, the panel starts the menu bar app's launchd
// job; a job that is not loaded points at scripts/start.sh instead.
test('starts the server from the desktop window', async ({ page }) => {
  await page.addInitScript(() => {
    const calls: string[] = [];
    (window as { calls?: string[] }).calls = calls;
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      invoke: async (cmd: string) => {
        calls.push(cmd);
        return cmd === 'server_start' ? calls.filter((c) => c === cmd).length > 1 : null;
      },
    };
  });
  await page.clock.install();
  await page.route('**/api/events*', (r) => r.abort('connectionrefused'));
  await page.goto('/');
  await page.locator('.statusbar').waitFor();
  await page.clock.fastForward(6000);
  const start = page.getByRole('button', { name: 'Start server' });
  await expect(start).toBeVisible({ timeout: 10_000 });

  await start.click();
  await expect(page.getByText(/not installed: run scripts\/start\.sh/)).toBeVisible();
  await start.click();
  await expect(page.getByText(/Starting the server/)).toBeVisible();
  expect(
    await page.evaluate(() => (window as { calls?: string[] }).calls?.filter((c) => c === 'server_start')),
  ).toEqual(['server_start', 'server_start']);
});

test('a browser tab has no Start server button', async ({ page }) => {
  await page.clock.install();
  await page.route('**/api/events*', (r) => r.abort('connectionrefused'));
  await page.goto('/');
  await page.locator('.statusbar').waitFor();
  await page.clock.fastForward(6000);
  await expect(page.getByText('The AgentView server is not running')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Start server' })).toHaveCount(0);
});
