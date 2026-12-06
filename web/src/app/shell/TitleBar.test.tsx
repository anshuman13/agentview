import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { TitleBar } from './TitleBar';

const css = readFileSync(new URL('../../styles/features/workbench.css', import.meta.url), 'utf8');

describe('TitleBar', () => {
  it('in Tauri drags the window and starts after the traffic lights', () => {
    const html = renderToStaticMarkup(<TitleBar tauri title="repo" />);
    expect(html).toBe(
      '<header class="titlebar" data-tauri-drag-region="true"><span class="titlebar-title" data-tauri-drag-region="true">repo</span></header>',
    );
    expect(css).toMatch(
      /\.titlebar \{[^}]*height: var\(--h-header\);[^}]*padding-left: calc\(var\(--space-24\) \* 3 \+ var\(--space-8\)\);/,
    );
  });

  it('outside Tauri has no bar, so no inset and no drag region', () => {
    expect(renderToStaticMarkup(<TitleBar tauri={false} title="repo" />)).toBe('');
  });
});
