import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'bun:test';
import { Button, Pressable, ShowAll } from './Button';

const html = (el: ReactElement) => renderToStaticMarkup(el);

describe('Button', () => {
  it('renders a button by default', () => {
    expect(html(createElement(Button, { variant: 'filled', size: 'sm' }, 'Go'))).toBe('<button type="button" class="btn btn-filled btn-sm">Go</button>');
  });

  it('renders an anchor with href, target and rel and the same classes', () => {
    const out = html(createElement(Button, { variant: 'filled', size: 'sm', href: 'https://x.test', target: '_blank', rel: 'noreferrer' }, 'Join'));
    expect(out).toBe('<a class="btn btn-filled btn-sm" href="https://x.test" target="_blank" rel="noreferrer">Join</a>');
  });
});

describe('ShowAll', () => {
  it('reads Show all N closed and Show less open', () => {
    expect(html(createElement(ShowAll, { count: 12, onClick: () => {} }))).toContain('>Show all 12<');
    expect(html(createElement(ShowAll, { count: 12, open: true, onClick: () => {} }))).toContain('>Show less<');
  });
});

describe('Pressable', () => {
  it('renders a chromeless button with the feature class, and the link look', () => {
    expect(html(createElement(Pressable, { className: 'x' }, 'Open'))).toBe('<button type="button" class="ui-pressable x">Open</button>');
    expect(html(createElement(Pressable, { link: true }, 'Open'))).toContain('class="ui-pressable ui-pressable-link"');
  });
});
