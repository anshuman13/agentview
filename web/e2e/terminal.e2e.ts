import { expect, test } from './test';
import { openCode } from './screens';

// The terminal pane on the stub: it opens with the shell's output, sends what is typed, sends a new size when the
// window changes, and paints with the theme tokens. Guards the xterm major bumps (DEP-06).
test('terminal opens, types, fits and follows the theme', async ({ page }, info) => {
  test.skip(info.project.name !== 'webkit', 'WebKit renders what the desktop app shows');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route(
    (u) => u.pathname === '/api/terms',
    (r) => r.fulfill({ json: [{ id: 'k1', name: 'zsh' }] }),
  );
  const sent: { t: string; d?: string; c?: number; r?: number }[] = [];
  await page.routeWebSocket(
    (u) => u.pathname === '/ws' && u.searchParams.has('term'),
    (ws) => {
      ws.send('~/agentview $ ');
      ws.onMessage((m) => sent.push(JSON.parse(String(m))));
    },
  );
  await openCode(page);
  await page.evaluate(() => window.dispatchEvent(new Event('agentview:terminal')));
  const rows = page.locator('.xterm-rows:visible');
  await expect(rows).toContainText('~/agentview $');

  const sizes = () => sent.filter((m) => m.t === 'r');
  await expect.poll(() => sizes().length).toBeGreaterThan(0);
  const first = sizes().at(-1)?.c ?? 0;
  expect(first).toBeGreaterThan(20);

  await page.locator('.term-pane.on').click();
  await page.keyboard.type('ls');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(() => sent.filter((m) => m.t === 'i').map((m) => m.d)).toEqual(['l', 's', '\x1bb']);

  await page.setViewportSize({ width: 1100, height: 900 });
  await expect.poll(() => sizes().at(-1)?.c ?? 0).toBeLessThan(first);

  const paint = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.color = 'var(--surf-panel)';
    document.body.append(probe);
    const want = getComputedStyle(probe).color;
    probe.remove();
    const el =
      document.querySelector('.term-pane.on .xterm-viewport') ?? document.querySelector('.term-pane.on .xterm');
    return { want, got: el && getComputedStyle(el).backgroundColor };
  });
  expect(paint.got).toBe(paint.want);
});
