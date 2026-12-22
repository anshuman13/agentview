import { afterEach, describe, expect, it } from 'bun:test';
import { cancelSignIn, readPrompt, sendSignInCode, signInView, startSignIn } from './signIn.js';
import type { ProviderLogin } from './types.js';

let done = 0;
const login = (script: string, paste = true): ProviderLogin => ({
  id: 'test',
  name: 'Test',
  state: 'lost',
  run: { cmd: ['/bin/sh', '-c', script], env: { WHO: 'alt' }, paste, done: () => done++ },
});
// Prints and reads as `claude auth login` does.
const CLAUDE = `echo "If the browser didn't open, visit:"; echo "https://claude.test/$WHO?b=$BROWSER&p=$$"
printf 'Paste code here if prompted > '; read code
[ "$code" = 'good#state' ] || { echo "Couldn't log in: That code wasn't accepted." >&2; exit 1; }`;
const DEVICE =
  '1. Open this link\n   \x1b[94mhttps://auth.test/device\x1b[0m\n\n2. Enter this one-time code \x1b[90m(expires in 15 minutes)\x1b[0m\n   \x1b[94mAB1C-2DEFG\x1b[0m\n';

afterEach(() => {
  cancelSignIn('test');
  done = 0;
});

describe('sign-in through the CLI', () => {
  it('gives the link without opening a browser, takes the code and reports the login', async () => {
    const view = await startSignIn(login(CLAUDE));
    expect(view).toMatchObject({ state: 'waiting', paste: true });
    expect(view.url).toStartWith('https://claude.test/alt?b=/usr/bin/true&p=');
    expect(await sendSignInCode('test', 'good#state')).toMatchObject({ state: 'done' });
    expect(done).toBe(1);
    expect(await sendSignInCode('test', 'good#state')).toBeNull();
  });

  it('says why a code was refused, and starts a new login after that', async () => {
    const { url } = await startSignIn(login(CLAUDE));
    expect(await sendSignInCode('test', 'bad')).toMatchObject({
      state: 'failed',
      error: "Couldn't log in: That code wasn't accepted.",
    });
    expect(done).toBe(0);
    const again = await startSignIn(login(CLAUDE));
    expect(again.state).toBe('waiting');
    expect(again.url).not.toBe(url);
  });

  it('uses a login that still waits again', async () => {
    const [a, b] = await Promise.all([startSignIn(login(CLAUDE)), startSignIn(login(CLAUDE))]);
    expect(a.url).toBe(b.url);
  });

  it('shows the code to type and is done when the CLI is', async () => {
    const view = await startSignIn(login(`printf '${DEVICE}'; read wait`, false));
    expect(view).toMatchObject({ url: 'https://auth.test/device', userCode: 'AB1C-2DEFG', paste: false });
    expect(await sendSignInCode('test', 'x')).toBeNull();
    cancelSignIn('test');
    expect(signInView('test')).toBeNull();
    expect((await startSignIn(login(`printf '${DEVICE}'`, false))).userCode).toBe('AB1C-2DEFG');
    await Bun.sleep(100);
    expect(signInView('test')?.state).toBe('done');
  });

  it('fails when the CLI gives no link', async () => {
    expect(await startSignIn(login('exec sleep 5'), 50)).toMatchObject({ state: 'failed' });
    expect(signInView('test')).toBeNull();
  });

  it('waits for the whole link', () => {
    expect(readPrompt('visit:\nhttps://claude.test/oa', true)).toBeNull();
    expect(readPrompt(DEVICE.slice(0, -8), false)).toBeNull();
  });
});
