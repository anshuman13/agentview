import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../../testing.js';

let home: string;
let mutes: typeof import('../../mutes.js');
let pins: typeof import('./pins.js');

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'pins-'));
  stubEnv('HOME', home);
  mutes = await import('../../mutes.js');
  pins = await import('./pins.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

describe('pins', () => {
  it('adds new pins first and ignores a repeat', async () => {
    await pins.pin('a');
    await pins.pin('b');
    await pins.pin('a');
    expect(await pins.listPins()).toEqual(['b', 'a']);
  });

  it('removing a chat for good drops its mute too', async () => {
    await mutes.mute('m');
    await mutes.mute('n');
    await pins.removeChat('m', true);
    expect(await mutes.listMutes()).toEqual(['n']);
  });

  it('removing a chat drops only its pin', async () => {
    await pins.pin('x');
    await pins.pin('y');
    await pins.removeChat('x', true);
    expect(await pins.listPins()).toEqual(['y', 'b', 'a']);
  });
});
