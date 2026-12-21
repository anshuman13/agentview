import { createHash, randomUUID } from 'node:crypto';

export const newId = () => randomUUID();
export const shortId = () => randomUUID().slice(0, 8);
export const hashId = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 16);
