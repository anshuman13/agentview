import { expect, test } from './test';

// DESK-12: with no server behind the window, a panel says so within 10 s instead of a full shell with a spinner, and
// it goes away once the event stream answers again.
test('shows the no-server panel while the stream is down and hides it when it is back', async ({ page }) => {
  await page.route('**/api/events*', (r) => r.abort('connectionrefused'));
  await page.goto('/');
  const panel = page.getByText('The AgentView server is not running');
  await expect(panel).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/menu bar app starts it/)).toBeVisible();

  await page.unroute('**/api/events*');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(panel).toBeHidden({ timeout: 10_000 });
});
