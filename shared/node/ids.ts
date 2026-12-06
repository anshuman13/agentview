import { createHash, randomUUID } from 'node:crypto';

// New ids come from here: a random UUID, its first 8 characters, or a stable 16-character id for a piece of text.
export const newId = () => randomUUID();
export const shortId = () => randomUUID().slice(0, 8);
export const hashId = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 16);
