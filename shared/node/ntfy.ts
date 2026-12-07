import os from 'node:os';
import path from 'node:path';
import { readJson } from './json.js';

const OBSERVE = path.join(os.homedir(), '.agentview/observe.json');

// A topic name on ntfy.sh or a full URL, from the environment or the ntfy key in observe.json. Off without either.
export async function ntfyTopic() {
  // biome-ignore lint/style/noProcessEnv: read per call; test-setup.ts clears it
  if (process.env.AGENTVIEW_NTFY) return process.env.AGENTVIEW_NTFY;
  const cfg = await readJson<{ ntfy?: unknown } | null>(OBSERVE, {});
  return typeof cfg?.ntfy === 'string' && cfg.ntfy ? cfg.ntfy : 'off';
}

async function ntfyUrl() {
  const topic = await ntfyTopic();
  if (topic === 'off') return null;
  return /^https?:\/\//.test(topic) ? topic : `https://ntfy.sh/${encodeURIComponent(topic)}`;
}

// An access token for the topic (the ntfyToken key in observe.json), sent as a bearer header.
export async function ntfyToken() {
  const cfg = await readJson<{ ntfyToken?: unknown } | null>(OBSERVE, {});
  return typeof cfg?.ntfyToken === 'string' && cfg.ntfyToken ? cfg.ntfyToken : '';
}

// Anyone who subscribes to the same name can read a public ntfy.sh topic, so without a token only the title goes there.
const isPublic = (url: string) => /^https?:\/\/ntfy\.sh(\/|$)/.test(url);

// A URL path as ntfy sees it; a bad escape is measured as written.
const decoded = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

// A public ntfy.sh topic without a token is guarded only by its name, and a short name is guessable.
export function topicWarning(topic: string, token: string) {
  const isUrl = /^https?:\/\//.test(topic);
  if (token || (isUrl && !isPublic(topic))) return '';
  const name = isUrl ? decoded(topic.replace(/^https?:\/\/ntfy\.sh\/?/, '').replace(/\/+$/, '')) : topic;
  return name.length < 20
    ? `warning: the ntfy topic "${name}" is short and guessable, anyone who subscribes to it reads the push titles; use 20 or more random characters or set ntfyToken`
    : '';
}

// HTTP header values must be ASCII; ntfy accepts RFC 2047 for the rest.
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);

export async function pushNtfy(title: string, subtitle: string, body: string, url: string, actions = '') {
  const to = await ntfyUrl();
  if (!to) return false;
  const token = await ntfyToken();
  const text = token || !isPublic(to) ? [subtitle, body].filter(Boolean).join('\n') : '';
  return fetch(to, {
    method: 'POST',
    headers: {
      Title: header(title),
      ...(url ? { Click: url } : {}),
      ...(actions ? { Actions: header(actions) } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: text,
    signal: AbortSignal.timeout(10_000),
  })
    .then((r) => r.ok)
    .catch(() => false);
}

// A push title that leads with the result: the first line of the output without Markdown marks, cut to 80
// characters, or the fallback when the output is empty.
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
