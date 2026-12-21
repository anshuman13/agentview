import { createHash } from 'node:crypto';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { entry, type Ctx, type Entry } from '../routeTypes.js';

// /diagram.html and its script: the page the phone app draws Mermaid diagrams in.
const html = (script: string) => `<!doctype html>
<html lang="en" data-theme="light">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=6, user-scalable=yes" />
    <title>Diagram</title>
    <style>
      :root { --bg: #ffffff; --fg: #191919; --err: #a42629; }
      :root[data-theme='dark'] { --bg: #191919; --fg: #efefef; --err: #f87f7f; }
      html, body { margin: 0; background: var(--bg); color: var(--fg); font: 13px -apple-system, sans-serif; }
      #diagram { padding: 12px; }
      #diagram svg { display: block; width: 100%; height: auto; }
      .error { color: var(--err); font-size: 12px; }
    </style>
  </head>
  <body>
    <div id="diagram"></div>
    <script type="module" src="${script}"></script>
  </body>
</html>
`;

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  // Mermaid puts style elements and attributes in its svg.
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

async function bundle() {
  const out = await Bun.build({
    entrypoints: [path.join(import.meta.dir, 'page.ts')],
    target: 'browser',
    format: 'esm',
    minify: true,
  });
  const packed = gzipSync(await out.outputs[0].arrayBuffer());
  return { packed, hash: createHash('sha256').update(packed).digest('hex').slice(0, 12) };
}

// Built on the first request and kept, gzipped, for the life of the process. A failed build is tried again.
let built: ReturnType<typeof bundle> | undefined;
function script() {
  built ??= bundle().catch((err) => {
    built = undefined;
    throw err;
  });
  return built;
}

export function diagramRoutes(): Record<string, Entry<Ctx>> {
  return {
    'GET /diagram.html': entry(async () => {
      const { hash } = await script();
      return new Response(html(`/diagram.js?v=${hash}`), {
        headers: { 'content-type': 'text/html', 'cache-control': 'no-cache', 'content-security-policy': CSP },
      });
    }),
    'GET /diagram.js': entry(async ({ req }) => {
      const { packed } = await script();
      const zipped = /\bgzip\b/.test(req.headers.get('accept-encoding') ?? '');
      return new Response(zipped ? packed : gunzipSync(packed), {
        headers: {
          'content-type': 'text/javascript',
          // The page names the script by its hash, so a changed script has a new address.
          'cache-control': 'public, max-age=31536000, immutable',
          vary: 'accept-encoding',
          ...(zipped && { 'content-encoding': 'gzip' }),
        },
      });
    }),
  };
}
