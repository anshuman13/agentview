// Web Push message encryption, RFC 8291 with the aes128gcm coding of RFC 8188, in one record.
import { createCipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';

export type PushKeys = { p256dh: string; auth: string };

// UnifiedPush carries at most 4096 bytes: this much content plus 86 of header, 16 of tag and 1 of padding.
export const MAX_CONTENT = 3993;
const RECORD = 4096;

function bytes(text: unknown, length: number) {
  if (typeof text !== 'string' || !/^[\w-]+={0,2}$/.test(text)) return null;
  const buf = Buffer.from(text, 'base64url');
  return buf.length === length ? buf : null;
}

const derive = (key: Buffer, salt: Buffer, info: Buffer | string, length: number) =>
  Buffer.from(hkdfSync('sha256', key, salt, info, length));

// Null when a key is missing or broken, so nothing is sent then. `from` fixes the sender's key and salt in tests.
export function encryptPush(
  content: Buffer,
  keys: Partial<PushKeys>,
  from?: { privateKey: Buffer; salt: Buffer },
): Buffer | null {
  const phone = bytes(keys.p256dh, 65);
  const auth = bytes(keys.auth, 16);
  if (!phone || !auth || content.length > MAX_CONTENT) return null;
  const ecdh = createECDH('prime256v1');
  if (from) ecdh.setPrivateKey(from.privateKey);
  else ecdh.generateKeys();
  let secret: Buffer;
  try {
    secret = ecdh.computeSecret(phone);
  } catch {
    // Not a point on the curve.
    return null;
  }
  const own = ecdh.getPublicKey();
  const salt = from?.salt ?? randomBytes(16);
  const ikm = derive(secret, auth, Buffer.concat([Buffer.from('WebPush: info\0'), phone, own]), 32);
  const cek = derive(ikm, salt, 'Content-Encoding: aes128gcm\0', 16);
  const nonce = derive(ikm, salt, 'Content-Encoding: nonce\0', 12);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const size = Buffer.alloc(5);
  size.writeUInt32BE(RECORD);
  size[4] = own.length;
  // 2 ends the content of the last record.
  return Buffer.concat([
    salt,
    size,
    own,
    cipher.update(content),
    cipher.update(Buffer.from([2])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

export const validKeys = (keys: Partial<PushKeys>) => encryptPush(Buffer.alloc(0), keys) !== null;
