import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { expect, it } from 'bun:test';

const src = join(import.meta.dir, '..');
const files = (dir: string, ext: RegExp): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p, ext) : ext.test(n) ? [p] : [];
  });

// The web app is desktop only: no phone widths, pointer or hover media rules.
const PHONE = /(max-width:\s*(900|600|480)px|min-width:\s*901px|pointer:\s*(coarse|fine)|hover:\s*(none|hover))/;

it('has no phone, pointer or hover media rules in CSS', () => {
  const hits = files(src, /\.css$/).flatMap((f) =>
    readFileSync(f, 'utf8')
      .split('\n')
      .flatMap((line, i) => (/@media/.test(line) && PHONE.test(line) ? [`${relative(src, f)}:${i + 1}`] : [])),
  );
  expect(hits).toEqual([]);
});

it('has no phone media queries or touch helpers in code', () => {
  const banned =
    /matchMedia\([^)]*(max-width:\s*(900|600|480)px|pointer:\s*coarse|hover:\s*none)|useNarrow|PhoneHeader|app\/touch\/|ui\/haptic|useLongPress|useSheetDrag|sheetLeave|--touch|--safe-|toast-offset-phone/;
  const hits = files(src, /\.(ts|tsx|css)$/)
    .filter((f) => !f.endsWith('desktopOnly.test.ts'))
    .flatMap((f) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .flatMap((line, i) => (banned.test(line) ? [`${relative(src, f)}:${i + 1}`] : [])),
    );
  expect(hits).toEqual([]);
});
