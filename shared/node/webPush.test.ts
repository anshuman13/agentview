import { expect, it } from 'bun:test';
import { createECDH } from 'node:crypto';
import { openPush, phoneKeys } from './testPush.js';
import { MAX_CONTENT, encryptPush, validKeys } from './webPush.js';

const b = (s: string) => Buffer.from(s, 'base64url');

// The published example of RFC 8291, Appendix A.
const RFC = {
  text: 'When I grow up, I want to be a watermelon',
  sender: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  phone: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  message:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

it("makes and opens the RFC's own example", () => {
  const made = encryptPush(Buffer.from(RFC.text), RFC, { privateKey: b(RFC.sender), salt: b(RFC.salt) });
  expect(made?.toString('base64url')).toBe(RFC.message);
  const phone = createECDH('prime256v1');
  phone.setPrivateKey(b(RFC.phone));
  expect(openPush(b(RFC.message), phone, b(RFC.auth))).toBe(RFC.text);
});

it('fits the largest content in 4096 bytes and opens again', () => {
  const { keys, open } = phoneKeys();
  const text = 'x'.repeat(MAX_CONTENT);
  const message = encryptPush(Buffer.from(text), keys);
  expect(message?.length).toBe(4096);
  expect(message && open(message)).toBe(text);
  expect(encryptPush(Buffer.from(`${text}x`), keys)).toBeNull();
});

it('refuses a missing or broken key', () => {
  const { keys } = phoneKeys();
  expect(validKeys(keys)).toBe(true);
  const offCurve = Buffer.alloc(65, 1);
  offCurve[0] = 4;
  for (const bad of [
    {},
    { p256dh: keys.p256dh },
    { auth: keys.auth },
    { ...keys, auth: keys.auth.slice(2) },
    { ...keys, p256dh: keys.p256dh.slice(4) },
    { ...keys, p256dh: `${keys.p256dh.slice(0, -1)}!` },
    { ...keys, p256dh: offCurve.toString('base64url') },
  ])
    expect(validKeys(bad)).toBe(false);
});
