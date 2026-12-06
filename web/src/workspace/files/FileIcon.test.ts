import { describe, expect, it } from 'bun:test';
import { kindOf } from './FileIcon';

describe('FileIcon kinds', () => {
  it('maps names to codicons, with file as the fallback', () => {
    expect(kindOf('package.json')).toBe('json');
    expect(kindOf('src/App.tsx')).toBe('file-code');
    expect(kindOf('README.md')).toBe('book');
    expect(kindOf('unknown.xyz')).toBe('file');
  });
});
