import { createDecipheriv, createECDH, hkdfSync, randomBytes, type ECDH } from 'node:crypto';

// The phone's side of RFC 8291, for tests.
export function openPush(message: Buffer, phone: ECDH, auth: Buffer) {
  const salt = message.subarray(0, 16);
  const sender = message.subarray(21, 21 + message[20]);
  const sealed = message.subarray(21 + message[20]);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), phone.getPublicKey(), sender]);
  const ikm = Buffer.from(hkdfSync('sha256', phone.computeSecret(sender), auth, info, 32));
  const key = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12));
  const d = createDecipheriv('aes-128-gcm', key, nonce);
  d.setAuthTag(sealed.subarray(-16));
  const padded = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]);
  return padded.subarray(0, padded.lastIndexOf(2)).toString();
}

export function phoneKeys() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const keys = { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') };
  return { keys, open: (message: Buffer) => openPush(message, ecdh, auth) };
}
