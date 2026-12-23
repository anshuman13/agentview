import os from 'node:os';
import path from 'node:path';
import { BadRequest } from './http.js';
import { readJson } from './json.js';
import { pushPayload, type PushExtra } from './pushPayload.js';
import { dropTarget, readTarget, saveTarget, type PushTarget } from './pushTarget.js';
import { encryptPush, validKeys } from './webPush.js';

let observeFile = path.join(os.homedir(), '.mekk/observe.json');
export const setObserveFile = (file: string) => {
  observeFile = file;
};

// Read per call, so an edit applies without a restart: the user's own ntfy server, a plain topic on it (also from the
// environment), the topic's access token, and the server's socket file on the Mac that runs it.
async function config() {
  const cfg = await readJson<Record<string, unknown> | null>(observeFile, {});
  const text = (key: string) => (typeof cfg?.[key] === 'string' ? cfg[key] : '');
  // biome-ignore lint/style/noProcessEnv: read per call; test-setup.ts clears it
  const topic = process.env.AGENTVIEW_NTFY || text('ntfy');
  return {
    server: text('ntfyServer'),
    topic: topic === 'off' ? '' : topic,
    token: text('ntfyToken'),
    socket: text('ntfySocket') || undefined,
  };
}

// Plain http stays inside NetBird (100.64.0.0/10) or on this Mac.
function privateHost(host: string) {
  if (host === '127.0.0.1') return true;
  const m = /^100\.(\d+)\.\d+\.\d+$/.exec(host);
  return !!m && Number(m[1]) >= 64 && Number(m[1]) <= 127;
}

// The scheme, host and port of an address a push may go to at all, else null. Never the public ntfy.sh.
function pushOrigin(address: string) {
  const u = URL.parse(address);
  if (!u || u.username || u.password || !/^https?:$/.test(u.protocol)) return null;
  if (/(^|\.)ntfy\.sh\.?$/.test(u.hostname)) return null;
  return u.protocol === 'https:' || privateHost(u.hostname) ? u.origin : null;
}

// The one check before anything is stored or sent: '' when the address is on the user's own server, else why not.
export function refusal(address: string, server: string) {
  if (!server) return 'no ntfyServer is set in ~/.mekk/observe.json';
  const own = pushOrigin(server);
  if (!own) return 'the ntfyServer in ~/.mekk/observe.json must be your own server, on https or a NetBird address';
  return pushOrigin(address) === own ? '' : 'it is not on the ntfyServer in ~/.mekk/observe.json';
}

// Said once when the server starts, without the topic or any address.
export async function pushStatus() {
  const { server, topic } = await config();
  const phone = await readTarget();
  const why = topic && refusal(topic, server);
  const lost = phone && refusal(phone.endpoint ?? '', server);
  return [
    (phone ? !lost : topic && !why) ? 'push on' : 'push off',
    why && `the ntfy topic is ignored: ${why}`,
    lost && 'the phone gets no pushes: its address is not on the ntfyServer',
  ]
    .filter(Boolean)
    .join('\n');
}

// Redirects are not followed, so a push cannot leave the server that was checked. A Mac cannot connect to its own
// NetBird address, so the one that runs ntfy goes through the socket.
const post = (url: string, headers: Record<string, string>, body: string | Uint8Array<ArrayBuffer>, unix?: string) =>
  fetch(url, { method: 'POST', headers, body, unix, redirect: 'manual', signal: AbortSignal.timeout(10_000) });

async function reachable(server: string, unix?: string) {
  try {
    const signal = AbortSignal.timeout(5_000);
    const r = await fetch(new URL('/v1/health', server), { unix, redirect: 'manual', signal });
    return r.ok;
  } catch {
    return false;
  }
}

const MAX_ENDPOINT = 1000;

// Stores the phone's registration in place of the one before. The answer never repeats an address.
export async function registerPush(body: Record<string, unknown>, origin: string) {
  const { endpoint, p256dh, auth } = body;
  if (typeof endpoint !== 'string' || Buffer.byteLength(endpoint) > MAX_ENDPOINT) throw new BadRequest('Bad endpoint');
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || !validKeys({ p256dh, auth }))
    throw new BadRequest('Bad push keys');
  const { server, socket } = await config();
  if (refusal(endpoint, server))
    return pushOrigin(server)
      ? { status: 400, body: { error: 'The endpoint is on another ntfy server', reason: 'other_server' } }
      : { status: 400, body: { error: 'No usable ntfy server is set on this Mac', reason: 'no_server' } };
  await saveTarget({ endpoint, p256dh, auth, origin });
  return { status: 200, body: { ok: true, reachable: await reachable(server, socket) } };
}

export async function removePush(body: Record<string, unknown>) {
  if (typeof body.endpoint !== 'string') throw new BadRequest('Bad endpoint');
  return { ok: true, removed: await dropTarget(body.endpoint) };
}

async function sendEncrypted(
  to: Partial<PushTarget>,
  { server, socket }: { server: string; socket?: string },
  push: Parameters<typeof pushPayload>[0],
) {
  const { endpoint = '' } = to;
  const message = !refusal(endpoint, server) && encryptPush(pushPayload(push, to.origin ?? '', Date.now()), to);
  if (!message) return false;
  const headers = { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400' };
  const r = await post(endpoint, headers, new Uint8Array(message), socket);
  if (r.status === 404 || r.status === 410) await dropTarget(endpoint);
  return r.ok;
}

// HTTP header values must be ASCII; ntfy accepts RFC 2047 for the rest.
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);

// Goes encrypted to the phone's endpoint when there is one, else as text to the plain topic. False when it was not sent.
export async function pushNtfy(
  title: string,
  subtitle: string,
  body: string,
  url: string,
  actions: string,
  extra: PushExtra,
) {
  const { server, topic, token, socket } = await config();
  const text = [subtitle, body].filter(Boolean).join('\n');
  const phone = await readTarget();
  if (phone) return sendEncrypted(phone, { server, socket }, { title, text, url, actions, extra }).catch(() => false);
  if (!topic || refusal(topic, server)) return false;
  const headers = {
    Title: header(title),
    ...(url ? { Click: url } : {}),
    ...(actions ? { Actions: header(actions) } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  return post(topic, headers, text, socket).then(
    (r) => r.ok,
    () => false,
  );
}

export function headline(output: string, fallback: string) {
  const line = output
    .split('\n')
    .map((l) =>
      l
        .replace(/^\s*(#+|[-*>]|\d+\.)\s+/, '')
        .replace(/[*_`]/g, '')
        .trim(),
    )
    .find(Boolean);
  if (!line) return fallback;
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}
