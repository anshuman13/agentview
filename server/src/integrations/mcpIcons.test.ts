import { expect, it } from 'bun:test';
import { iconCandidates, iconDomain } from './mcpIcons.js';

it('iconDomain', () => {
  expect(iconDomain('claude.ai Google Drive')).toBe('drive.google.com');
  expect(iconDomain('claude.ai Slack')).toBe('slack.com');
  expect(iconDomain('claude.ai Kiwi.com')).toBe('kiwi.com');
  expect(iconDomain('claude.ai Asana (2)')).toBe('asana.com');
  expect(iconDomain('grafana_prod', 'https://mcp.prod.example.com/mcp/grafana')).toBe('grafana.com');
  expect(iconDomain('products_prod', 'https://mcp.prod.example.com/mcp/products')).toBe('example.com');
  expect(iconDomain('aimlinterviews', 'npx -y aimlinterviews-mcp')).toBeNull();
  expect(iconDomain('claude.ai Adobe for creativity')).toBe('adobe.com');
  expect(iconDomain('claude.ai Work thing')).toBeNull();
});

it('iconCandidates reads the whole head and skips sign-in redirects', () => {
  const styles = `<style>${'x'.repeat(300_000)}</style>`;
  const page = `<html><head>${styles}<link rel="icon" href="/f/favicon.png"></head><body><link rel="icon" href="/body.png"></body>`;
  expect(iconCandidates('intercom.com', page, 'https://www.intercom.com/')).toEqual([
    'https://www.intercom.com/f/favicon.png',
    'https://intercom.com/favicon.ico',
  ]);
  const signIn = '<head><link rel="icon" href="https://accounts.example/g.ico"></head>';
  expect(iconCandidates('example.com', signIn, 'https://accounts.example/signin')).toEqual([
    'https://example.com/favicon.ico',
  ]);
  expect(iconCandidates('example.com', null, 'https://example.com/')).toEqual(['https://example.com/favicon.ico']);
  for (const d of ['calendar.google.com', 'docs.google.com', 'sheets.google.com', 'slides.google.com']) {
    expect(iconCandidates(d, null, `https://${d}/`)).toHaveLength(1);
    expect(iconCandidates(d, null, `https://${d}/`)[0]).not.toEndWith('/favicon.ico');
  }
});
