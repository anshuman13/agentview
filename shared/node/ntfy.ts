import os from 'node:os';
import path from 'node:path';
import { readJson } from './json.js';

const OBSERVE = path.join(os.homedir(), '.agentview/observe.json');

// A topic name on ntfy.sh or a full URL, from the environment or the ntfy key in observe.json. Off without either.
export async function ntfyTopic() {
  if (process.env.AGENTVIEW_NTFY) return process.env.AGENTVIEW_NTFY;
  const cfg = await readJson<{ ntfy?: unknown } | null>(OBSERVE, {});
  return typeof cfg?.ntfy === 'string' && cfg.ntfy ? cfg.ntfy : 'off';
}

async function ntfyUrl() {
  const topic = await ntfyTopic();
  if (topic === 'off') return null;
  return /^https?:\/\//.test(topic) ? topic : `https://ntfy.sh/${encodeURIComponent(topic)}`;
}

// HTTP header values must be ASCII; ntfy accepts RFC 2047 for the rest.
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);

export async function pushNtfy(title: string, subtitle: string, body: string, url: string, actions = '') {
  const to = await ntfyUrl();
  if (!to) return false;
  return fetch(to, {
    method: 'POST',
    headers: { Title: header(title), ...(url ? { Click: url } : {}), ...(actions ? { Actions: header(actions) } : {}) },
    body: [subtitle, body].filter(Boolean).join('\n'),
    signal: AbortSignal.timeout(10_000),
  })
    .then((r) => r.ok)
    .catch(() => false);
}
