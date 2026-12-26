import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { ASSISTANT_DIR } from '../config.js';
import { BadRequest } from '../../../shared/node/http.js';
import { DAY } from '../../../shared/time.js';

// Photos sent with an answer to a job. The answer names one as [Image: <name>], and only names made here are read.
const PHOTOS = path.join(ASSISTANT_DIR, 'photos');
// As long as the thread itself (rows.ts), since a job that waits may still need its photo.
const KEEP_MS = 90 * DAY;
const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' } as const;
const MARK = /\[Image: ([0-9a-f-]{36}\.(?:jpg|png|webp|gif))\]/g;

export type Prompt = string | Exclude<SDKUserMessage['message']['content'], string>;

async function prune(now: number) {
  for (const name of await readdir(PHOTOS)) {
    const file = path.join(PHOTOS, name);
    if ((await stat(file)).mtimeMs < now - KEEP_MS) await unlink(file);
  }
}

export async function keepPhoto(data: unknown, mime: unknown) {
  const type = Object.entries(TYPES).find(([, m]) => m === mime)?.[0];
  const bytes = Buffer.from(typeof data === 'string' ? data : '', 'base64');
  if (!type || !bytes.length) throw new BadRequest('That is not a photo Mordin can read');
  await mkdir(PHOTOS, { recursive: true });
  const name = `${randomUUID()}.${type}`;
  await writeFile(path.join(PHOTOS, name), bytes);
  void prune(Date.now()).catch(() => undefined);
  return name;
}

// The prompt with the photos it names after its text. One that is gone is said to be, so the result can tell.
export async function withPhotos(text: string): Promise<Prompt> {
  const photos = new Map<string, { label: string; data: string | null }>();
  for (const [, name] of text.matchAll(MARK)) {
    if (photos.has(name)) continue;
    const data = await readFile(path.join(PHOTOS, name), 'base64').catch(() => null);
    photos.set(name, { label: `Photo ${photos.size + 1}`, data });
  }
  if (!photos.size) return text;
  const words = text.replace(MARK, (_, name: string) => {
    const p = photos.get(name);
    return p?.data ? `(${p.label}, below)` : '(a photo that could not be opened)';
  });
  const images = [...photos].flatMap(([name, { label, data }]) => {
    if (!data) return [];
    const media_type = TYPES[name.split('.')[1] as keyof typeof TYPES];
    return [
      { type: 'text' as const, text: label },
      { type: 'image' as const, source: { type: 'base64' as const, media_type, data } },
    ];
  });
  return [{ type: 'text', text: words }, ...images];
}
