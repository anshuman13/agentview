import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { HOSTILE_DIAGRAMS } from '../../../../scripts/stub/fixtures/hostileDiagrams.js';
import { createRoutes, type RouteDeps } from '../routes.js';

const { dispatch } = createRoutes({ chats: () => new Map() } as unknown as RouteDeps);
let server: ReturnType<typeof Bun.serve>;
beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (req) => dispatch(req, new URL(req.url), '127.0.0.1'),
  });
});
afterAll(() => server.stop(true));

describe('diagram page', () => {
  it('serves the page with its policy and the script it names', async () => {
    const page = await fetch(new URL('/diagram.html', server.url));
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toStartWith('text/html');
    expect(page.headers.get('content-security-policy')).toContain("script-src 'self';");
    const src = /<script type="module" src="([^"]+)"/.exec(await page.text())?.[1] ?? '';
    for (const encoding of ['gzip', 'identity']) {
      const js = await fetch(new URL(src, server.url), { headers: { 'accept-encoding': encoding } });
      expect(js.status).toBe(200);
      expect(js.headers.get('content-type')).toStartWith('text/javascript');
      expect(await js.text()).toContain('window.render=');
    }
  });

  // Bun.WebView drives the system WebKit, which only macOS has.
  it.skipIf(process.platform !== 'darwin')(
    'draws diagrams with script payloads without running or keeping them',
    async () => {
      await using view = new Bun.WebView({ width: 400, height: 600 });
      await view.navigate(new URL('/diagram.html', server.url).href);
      // The phone calls render after the load event; navigate() returns before it.
      await view.evaluate(
        "document.readyState === 'complete' || new Promise((r) => addEventListener('load', () => r(true)))",
      );
      await view.evaluate('void (window.ran = [], window.alert = (x) => window.ran.push(String(x)))');
      for (const src of HOSTILE_DIAGRAMS) {
        const found = await view.evaluate(`(async () => {
          await window.render(${JSON.stringify(src)}, false);
          const box = document.getElementById('diagram');
          const running = (el) =>
            ['script', 'iframe', 'object', 'embed'].includes(el.localName) ||
            (el.localName === 'style' && /javascript:|expression\\(/i.test(el.textContent));
          const unsafe = (a) => /^on/i.test(a.name) || /javascript:/i.test(a.value.replace(/\\s/g, ''));
          const bad = [...box.querySelectorAll('*')].flatMap((el) => [
            ...(running(el) ? ['<' + el.localName + '>'] : []),
            ...[...el.attributes].filter(unsafe).map((a) => el.localName + ' ' + a.name + '=' + a.value),
          ]);
          for (const node of box.querySelectorAll('.node, a')) node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
          await new Promise((r) => setTimeout(r, 50));
          return { svgs: box.querySelectorAll('svg').length > 0, bad, ran: window.ran };
        })()`);
        expect(found).toEqual({ svgs: true, bad: [], ran: [] });
      }
      const error = await view.evaluate(
        `window.render('flowchart TD\\n A[', true).then(() => [document.documentElement.dataset.theme, document.querySelector('#diagram .error')?.textContent])`,
      );
      expect(error).toEqual(['dark', expect.stringContaining('Parse error')]);
    },
    20_000,
  );
});
