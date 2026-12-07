import { expect, test } from './test';
import { HOSTILE_DIAGRAMS } from './fixtures/hostileDiagrams';
import { openExplorer } from './screens';

// clean() on WebKit's own HTML parser (docs/audits/2026-12-foundation/security.md): the unit tests run it on a fake
// element tree, so parser quirks and mXSS payloads are checked here in the docs pane of a stubbed README.md.
const PAYLOADS = [
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></p></noscript>',
  '<svg><style><img src=x onerror=alert(2)></style></svg>',
  '<math><mtext><table><mglyph><style><img src=x onerror=alert(3)></style></mglyph></table></mtext></math>',
  '<template><template><img src=x onerror=alert(4)></template><script>alert(5)</script></template>',
  '<a href="jAvAsCrIpT:alert(6)">mixed case</a>',
  '<a href="&#106;avascript:alert(7)">entity</a>',
  '<img srcset="javascript:alert(8)" alt="srcset">',
  '<form><button formaction="javascript:alert(9)">go</button></form>',
  '<a href=" javascript:alert(10)">leading space</a>',
  '<a href="java&#x09;script:alert(11)">tab</a>',
];
const doc = `# Sanitizer\n\n${PAYLOADS.map((p, i) => `${p}\n\nmarker ${i}`).join('\n\n')}\n`;

const SAFE_URL = /^(https?:|mailto:|#|\/api\/)/i;
const BANNED = ['script', 'iframe', 'object', 'embed', 'template', 'style', 'svg', 'math', 'form', 'noscript'];

test('the docs pane strips mXSS and namespace payloads', async ({ page }) => {
  const dialogs: string[] = [];
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  await page.route(
    (u) => u.pathname === '/api/file',
    (r) => r.fulfill({ json: { content: doc } }),
  );
  await openExplorer(page);
  await page.getByRole('tree', { name: 'Files' }).locator('[data-path="README.md"]').click();
  const pane = page.locator('article.doc');
  await expect(pane).toContainText(`marker ${PAYLOADS.length - 1}`);

  const found = await pane.evaluate(
    (root, [safe, banned]) => {
      const url = new RegExp(safe, 'i');
      const attr = (a: Attr) =>
        /^on|^formaction$|^srcset$/i.test(a.name) ||
        ((a.name === 'href' || a.name === 'src') && !url.test(a.value.trim()));
      return [...root.querySelectorAll('*')].flatMap((el) => [
        ...(banned.includes(el.localName) ? [`<${el.localName}>`] : []),
        ...[...el.attributes].filter(attr).map((a) => `${el.localName} ${a.name}=${a.value}`),
      ]);
    },
    [SAFE_URL.source, BANNED] as const,
  );
  expect(found).toEqual([]);
  await page.waitForTimeout(300);
  expect(dialogs).toEqual([]);
});

// Diagrams skip clean(): mermaid's own securityLevel 'strict' (renderDiagram.ts) is the only guard on chat text, so the
// payloads in chat c6 (init directive, click and link lines, html labels, url() styles) are checked in the real svg.
test('chat diagrams carry no script, handler or javascript: url', async ({ page }) => {
  const dialogs: string[] = [];
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  await page.goto('/?chat=c6');
  const reply = page.locator('.brief .tr [id="turn-ad"]');
  await expect(reply.getByText('The end.')).toBeVisible();
  await expect(reply.locator('.md-dia-svg svg')).toHaveCount(HOSTILE_DIAGRAMS.length);

  const found = await reply.evaluate((root) => {
    const running = (el: Element) =>
      ['script', 'iframe', 'object', 'embed'].includes(el.localName) ||
      (el.localName === 'style' && /javascript:|expression\(/i.test(el.textContent ?? ''));
    const unsafe = (a: Attr) => /^on/i.test(a.name) || /javascript:/i.test(a.value.replace(/\s/g, ''));
    return [...root.querySelectorAll('.md-dia-svg *')].flatMap((el) => [
      ...(running(el) ? [`<${el.localName}>`] : []),
      ...[...el.attributes].filter(unsafe).map((a) => `${el.localName} ${a.name}=${a.value}`),
    ]);
  });
  expect(found).toEqual([]);
  for (const node of await reply.locator('.md-dia-svg .node').all()) await node.click({ force: true });
  await page.waitForTimeout(300);
  expect(dialogs).toEqual([]);
});
