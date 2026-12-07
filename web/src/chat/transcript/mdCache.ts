const MAX = 500;
const cache = new Map<string, string>();

export function mdKey(id: string, text: string) {
  return `${id}\n${text}`;
}

export function cachedHtml(key: string) {
  return cache.get(key);
}

export function storeHtml(key: string, html: string) {
  cache.delete(key);
  cache.set(key, html);
  // biome-ignore lint/style/noNonNullAssertion: the map is over its size, so it has a first key
  if (cache.size > MAX) cache.delete(cache.keys().next().value!);
}
