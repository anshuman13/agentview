import { describe, expect, it } from 'bun:test';
import { webPath } from './web.js';

describe('webPath', () => {
  it('maps design page asset requests to the root and leaves pages to the index fallback', () => {
    expect(webPath('/')).toBe('index.html');
    expect(webPath('/assets/main-1.js')).toBe('/assets/main-1.js');
    expect(webPath('/design/assets/main-1.js')).toBe('/assets/main-1.js');
    expect(webPath('/design/manifest.webmanifest')).toBe('/manifest.webmanifest');
    expect(webPath('/design/button')).toBe('/design/button');
    expect(webPath('/design')).toBe('/design');
  });
});
