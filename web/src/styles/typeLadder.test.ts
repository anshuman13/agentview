import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { expect, it } from 'bun:test';

const css = readFileSync(join(__dirname, 'tokens.css'), 'utf8');
const root = css.match(/:root\s*\{([\s\S]*?)\n\}/)![1];
const vars = new Map([...root.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));

it('has four type sizes plus the reading size and nothing else', () => {
  const sizes = Object.fromEntries([...vars].filter(([k]) => k.startsWith('text-')));
  expect(sizes).toEqual({
    'text-meta': '11px',
    'text-small': '12px',
    'text-body': '13px',
    'text-title': '16px',
    'text-reading': '15px',
    'text-reading-line': '21px',
  });
  expect([...vars.keys()].filter((k) => /^(fs|type)-/.test(k))).toEqual([]);
});

it('feature CSS sets font sizes only from the type tokens', () => {
  const dir = join(__dirname, 'features');
  const bad = readdirSync(dir)
    .filter((f) => f.endsWith('.css'))
    .flatMap((f) =>
      [
        ...readFileSync(join(dir, f), 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .matchAll(/font-size:\s*([^;}]+)/g),
      ]
        .map((m) => m[1].trim())
        .filter(
          (v) =>
            !/^(var\(--(text-[a-z]+|code-fs|icon(-[a-z]+)?)\)|inherit|\d*\.?\d+em|\d+%|calc\(.*var\(--(text-[a-z]+|code-fs|icon(-[a-z]+)?)\).*\))( !important)?$/.test(
              v,
            ),
        )
        .map((v) => `${f}: ${v}`),
    );
  expect(bad).toEqual([]);
});
