import { describe, expect, it } from 'bun:test';
import { BY_EXT, BY_NAME, FOLDER, kindOf } from './FileIcon';

describe('FileIcon colors', () => {
  it('maps every kind to a hue token', () => {
    const kinds = [...Object.values(BY_NAME), ...BY_EXT.map(([, kind]) => kind), kindOf('unknown.xyz')];
    for (const color of [...kinds.map(([, c]) => c), FOLDER]) expect(color).toMatch(/^var\(--hue-[a-z]+\)$/);
  });
});
