import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'bun:test';
import { Loading } from './Skeleton';

const html = (el: ReactElement) => renderToStaticMarkup(el);

describe('Loading', () => {
  it('is the 2px loading bar on a busy box, not a spinner', () => {
    const out = html(createElement(Loading));
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('class="ui-loadbar" role="progressbar" aria-label="Loading"');
    expect(out).not.toContain('spin');
  });
});
