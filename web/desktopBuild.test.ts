import { expect, test } from 'bun:test';
import app from '../app/package.json';

// The live server serves web/dist, so the desktop build (no CSP meta, its own policy) must never write there.
test('the desktop build writes to its own folder, not the web/dist the server serves', async () => {
  process.env.AGENTVIEW_TARGET = 'desktop';
  const config = (await import('./vite.config')).default as { build?: { outDir?: string } };
  delete process.env.AGENTVIEW_TARGET;
  expect(config.build?.outDir).toBe('dist-desktop');
  expect(app.scripts['build:ui']).toContain('../web/dist-desktop/.');
  expect(app.scripts['build:ui']).not.toMatch(/web\/dist\//);
});
