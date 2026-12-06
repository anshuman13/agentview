export const NAME_HUES = ['blue', 'violet', 'teal', 'amber', 'magenta', 'sky', 'green', 'orange'] as const;
export type NameHue = (typeof NAME_HUES)[number];

// Java String.hashCode over UTF-16 code units, then floorMod, so Kotlin gets the same index.
export function nameHueIndex(name: string, n: number = NAME_HUES.length): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
  return ((h % n) + n) % n;
}

export const nameHue = (name: string): NameHue => NAME_HUES[nameHueIndex(name)];

export const nameHueVar = (name: string): string => `var(--hue-${nameHue(name)})`;
