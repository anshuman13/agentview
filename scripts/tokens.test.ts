import { expect, it } from 'bun:test';
import { Glob } from 'bun';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { type App, failures, type Source, type Theme } from './contrast.js';
import { COMMAND, colours, generate, readSource, root } from './tokens.js';

const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

it('has generated both apps from the source', () => {
  for (const [file, text] of Object.entries(generate(readSource())))
    expect(read(file) === text, `${file} is out of date: run ${COMMAND} and commit the result`).toBe(true);
});

// Until the phone reads its generated file, its own list must say the same. Goes when it does.
it('holds the colours the phone uses now', () => {
  const inUse = (file: string, blocks: Record<Theme, RegExp>, value: RegExp, hex: (m: RegExpMatchArray) => string) => {
    const list = (theme: Theme) =>
      Object.fromEntries([...(blocks[theme].exec(read(file))?.[0] ?? '').matchAll(value)].map((m) => [m[1], hex(m)]));
    return { dark: list('dark'), light: list('light') };
  };
  const source = (app: App) => {
    const all = colours(readSource(), app);
    return {
      dark: Object.fromEntries(all.map((c) => [c.name, c.dark])),
      light: Object.fromEntries(all.map((c) => [c.name, c.light])),
    };
  };
  expect(
    inUse(
      'android/app/src/main/kotlin/no/pradhan/agentview/nativeapp/ui/Tokens.kt',
      { dark: /val DarkColors[\s\S]*?\n\)/, light: /val LightColors[\s\S]*?\n\)/ },
      /(\w+) = Color\(0x(\w\w)(\w{6})\)/g,
      (m) => `#${m[3]}${m[2] === 'FF' ? '' : m[2]}`.toLowerCase(),
    ),
  ).toEqual(source('phone'));
});

// The files that may write a colour by its value: the generated ones, the file icons' brand marks and the terminal's 256
// colours. Tests may too.
const RAW_ALLOWED = ['theme/colours.rs', 'theme/file_icon.rs', 'workspace/terminal/rules.rs'];
const RAW_RUST = /0x[0-9a-f]{6}(?:[0-9a-f]{2})?\b|"#[0-9a-f]{3,8}"|\b(?:white|black)\(\)|\bhsla\(/gi;

function rawColours(dir: string, ext: string, raw: RegExp): string[] {
  return [...new Glob(`**/*.${ext}`).scanSync(path.join(root, dir))]
    .filter((file) => !RAW_ALLOWED.includes(file) && path.basename(file) !== 'tests.rs')
    .flatMap((file) => {
      const code = read(path.join(dir, file))
        .split('#[cfg(test)]\nmod tests {')[0]
        .replace(/^\s*\/\/.*$/gm, '');
      return [...code.matchAll(raw)].map((m) => `${file}: ${m[0]}`);
    })
    .sort();
}

it('has no raw colours in the views', () => {
  expect(rawColours('desktop/app/src', 'rs', RAW_RUST)).toEqual([]);
});

// What today's colours do not reach, with the value they do. The new palette empties this list. Only a role
// that moves in from a view may add its own.
const KNOWN: Record<string, number> = {
  'dark desktop: primary on cardHover': 2.95,
  'dark desktop: primary on field': 2.88,
  'dark desktop: primary on hover': 2.88,
  'dark desktop: primary on selected over page': 2.49,
  'dark desktop: primary on focusSelected': 2.78,
  'dark desktop: onPrimary on accent': 2.43,
  'dark desktop: failed and done, deuteranopia': 5.35,
  'dark desktop: waiting and done, protanopia': 3.79,
  'dark desktop: ansi0 on panel': 1.13,
  'dark desktop: loss on selected over page': 4.36,
  'dark phone: muted on selected over page': 3.67,
  'dark phone: muted on selected over groupCard': 3.9,
  'dark phone: accent on selected over page': 3.94,
  'dark phone: accent on selected over groupCard': 4.18,
  'dark phone: done on selected over page': 3.78,
  'dark phone: done on selected over groupCard': 4.01,
  'dark phone: waiting on selected over page': 4.14,
  'dark phone: waiting on selected over groupCard': 4.4,
  'dark phone: failed on selected over page': 3.81,
  'dark phone: failed on selected over groupCard': 4.05,
  'dark phone: info on selected over page': 3.63,
  'dark phone: info on selected over groupCard': 3.86,
  'dark phone: focus on field': 2.92,
  'dark phone: focus on selected over page': 2.33,
  'dark phone: focus on selected over groupCard': 2.47,
  'dark phone: control on selected over page': 2.6,
  'dark phone: accent on own 16% over overlay': 4.08,
  'dark phone: done on own 16% over overlay': 4,
  'dark phone: waiting on own 16% over overlay': 4.3,
  'dark phone: failed on own 16% over overlay': 4.01,
  'dark phone: synKeyword on done 16% over page': 4.36,
  'dark phone: synKeyword on failed 16% over page': 4.34,
  'dark phone: synKeyword on diffAddSoft over page': 4.33,
  'dark phone: synComment on done 16% over page': 4.22,
  'dark phone: synComment on failed 16% over page': 4.2,
  'dark phone: synComment on diffAddSoft over page': 4.19,
  'dark phone: synComment on diffDelSoft over page': 4.36,
  'dark phone: synInvalid on done 16% over page': 4.32,
  'dark phone: synInvalid on failed 16% over page': 4.3,
  'dark phone: synInvalid on diffAddSoft over page': 4.29,
  'dark phone: synInvalid on diffDelSoft over page': 4.46,
  'dark phone: gain on selected over page': 3.78,
  'dark phone: loss on selected over page': 3.37,
  'dark phone: accent and work': 1.59,
  'dark phone: accent and work, protanopia': 1.7,
  'dark phone: accent and work, deuteranopia': 1.52,
  'dark phone: accent and personal, protanopia': 3.68,
  'dark phone: failed and done, deuteranopia': 5.35,
  'dark phone: waiting and done, protanopia': 3.79,
  'dark phone: work and personal, protanopia': 5.2,
  'light desktop: agent on page': 2.03,
  'light desktop: agent on side': 1.83,
  'light desktop: agent on chrome': 1.65,
  'light desktop: agent on panel': 1.91,
  'light desktop: agent on overlay': 2.03,
  'light desktop: agent on card': 1.93,
  'light desktop: agent on cardHover': 1.78,
  'light desktop: agent on field': 1.7,
  'light desktop: agent on hover': 1.7,
  'light desktop: agent on selected over page': 1.54,
  'light desktop: agent on focusSelected': 1.64,
  'light desktop: done on own 16% over side': 4.36,
  'light desktop: waiting on own 16% over side': 4.49,
  'light desktop: agent on own 16% over page': 1.8,
  'light desktop: agent on own 16% over side': 1.65,
  'light desktop: agent on own 16% over card': 1.73,
  'light desktop: agent on own 16% over overlay': 1.8,
  'light desktop: failed and waiting, deuteranopia': 2.64,
  'light desktop: failed and done, deuteranopia': 0.51,
  'light desktop: waiting and done, protanopia': 4.4,
  'light desktop: waiting and done, deuteranopia': 2.91,
  'light desktop: ansi0 on panel': 1.15,
  'light desktop: bracket2 on page': 3.92,
  'light desktop: gain on cardHover': 4.46,
  'light desktop: gain on selected over page': 3.84,
  // The zero tile writes in fg_strong, so this one does not show.
  'light desktop: heatText on heat0': 1.34,
  'light desktop: heatText on heatGain1': 2.15,
  'light desktop: heatText on heatGain2': 2.77,
  'light desktop: heatText on heatGain3': 4.31,
  'light desktop: heatText on heatLoss1': 2.19,
  'light desktop: heatText on heatLoss2': 2.83,
  'light desktop: heatText on heatLoss3': 3.66,
  'light desktop: loss on selected over page': 4.06,
  'light desktop: running on page': 2.05,
  'light desktop: synString on done 16% over page': 4.03,
  'light desktop: synString on failed 16% over page': 3.91,
  'light phone: muted on selected over page': 4.34,
  'light phone: muted on selected over groupCard': 4.18,
  'light phone: done on selected over groupCard': 4.46,
  'light phone: modified on selected over groupCard': 4.4,
  'light phone: muted on done 16% over page': 4.41,
  'light phone: muted on failed 16% over page': 4.28,
  'light phone: muted on diffDelSoft over page': 4.43,
  'light phone: synString on done 16% over page': 3.94,
  'light phone: synString on failed 16% over page': 3.83,
  'light phone: synString on diffAddSoft over page': 4.03,
  'light phone: synString on diffDelSoft over page': 3.96,
  'light phone: synString on diffAddSoft over well': 4.11,
  'light phone: synString on diffDelSoft over well': 4.04,
  'light phone: synOperator on done 16% over page': 4.41,
  'light phone: synOperator on failed 16% over page': 4.28,
  'light phone: synOperator on diffDelSoft over page': 4.43,
  'light phone: synComment on done 16% over page': 4.09,
  'light phone: synComment on failed 16% over page': 3.97,
  'light phone: synComment on diffAddSoft over page': 4.18,
  'light phone: synComment on diffDelSoft over page': 4.11,
  'light phone: synComment on diffAddSoft over well': 4.26,
  'light phone: synComment on diffDelSoft over well': 4.19,
  'light phone: gain on selected over page': 3.84,
  'light phone: loss on selected over page': 4.05,
  'light phone: chart2 on groupCard': 2.98,
  'light phone: chart3 on page': 2.74,
  'light phone: chart3 on side': 2.81,
  'light phone: chart3 on groupCard': 2.62,
  'light phone: chart4 on page': 2.11,
  'light phone: chart4 on side': 2.16,
  'light phone: chart4 on groupCard': 2.02,
  'light phone: chart5 on page': 2.62,
  'light phone: chart5 on side': 2.69,
  'light phone: chart5 on groupCard': 2.51,
  'light phone: accent and work': 4.16,
  'light phone: accent and work, protanopia': 4.36,
  'light phone: accent and work, deuteranopia': 4.05,
  'light phone: accent and personal, protanopia': 2.02,
  'light phone: failed and waiting, deuteranopia': 2.64,
  'light phone: failed and done, deuteranopia': 0.51,
  'light phone: waiting and done, protanopia': 4.4,
  'light phone: waiting and done, deuteranopia': 2.91,
  'light phone: work and personal, protanopia': 4.18,
};

it('keeps text readable and meanings apart, but for the known failures', () => {
  expect(failures(readSource())).toEqual(KNOWN);
});

const withColours = (theme: Theme, values: Record<string, string>): Source => {
  const src = readSource();
  for (const [role, hex] of Object.entries(values)) src.roles[role][theme] = hex;
  return src;
};

it('fails on pink text on white, and on an error that looks like the accent', () => {
  const pink = failures(withColours('light', { accent: '#ff91ac' }));
  expect(pink['light desktop: accent on page']).toBeCloseTo(2.1, 1);
  expect(pink['light phone: accent on page']).toBeLessThan(4.5);
  const alike = failures(withColours('dark', { accent: '#ff91ac', failed: '#ff9da6' }));
  expect(alike['dark desktop: accent and failed']).toBeCloseTo(3.2, 1);
});
