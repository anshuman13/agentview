import { describe, expect, it } from 'bun:test';
import { keyWords, overlap, repeatedInFolder, samePage, similarClaim } from './claimMatch';

describe('samePage', () => {
  const pages = [
    { id: 'r', title: 'Billing', state: 'rejected' },
    { id: 'p1', title: 'Importer', state: null },
    { id: 'p2', title: 'Deploys', state: 'proposed' },
  ];

  it('matches case, punctuation, a leading the and a trailing plural s', () => {
    expect(samePage('The importers', pages)?.id).toBe('p1');
    expect(samePage('IMPORTER!', pages)?.id).toBe('p1');
    expect(samePage('Deploy', pages)?.id).toBe('p2');
  });

  it('skips a rejected page and a different title', () => {
    expect(samePage('Billing', pages)).toBeUndefined();
    expect(samePage('Importer pipeline', pages)).toBeUndefined();
    expect(samePage('  ', pages)).toBeUndefined();
  });
});

describe('overlap', () => {
  it('is the share of the shorter text key words found in the other', () => {
    expect(
      overlap(keyWords('gateway limits requests'), keyWords('The gateway limits each user requests per minute')),
    ).toBe(1);
    expect(overlap(keyWords('alpha beta gamma delta epsilon'), keyWords('alpha beta gamma other words'))).toBe(0.6);
  });

  it('is 0 when either side has no key words', () => {
    expect(overlap(keyWords(''), keyWords('gateway limits'))).toBe(0);
    expect(overlap(keyWords('to be or'), keyWords('to be or'))).toBe(0);
  });
});

describe('similarClaim', () => {
  const claims = [
    { id: 'a', text: 'alpha beta gamma delta epsilon' },
    { id: 'b', text: 'unrelated words entirely' },
  ];

  it('matches at the threshold and not below it', () => {
    expect(similarClaim('alpha beta gamma zulu yankee', claims)?.id).toBe('a');
    expect(similarClaim('alpha beta zulu yankee xray', claims)).toBeUndefined();
  });

  it('returns the best match, the first of equals, and nothing for empty words', () => {
    expect(
      similarClaim('alpha beta gamma delta zulu', [
        { id: 'x', text: 'alpha beta gamma' },
        { id: 'y', text: 'alpha beta gamma delta' },
      ])?.id,
    ).toBe('x');
    expect(
      similarClaim('alpha beta gamma', [
        { id: 'x', text: 'alpha beta zulu' },
        { id: 'y', text: 'alpha beta gamma delta' },
      ])?.id,
    ).toBe('y');
    expect(similarClaim('a an', claims)).toBeUndefined();
  });
});

describe('repeatedInFolder', () => {
  const claim = (id: string, text: string, folder?: string) => ({ id, text, folder });

  it('marks similar claims of one folder, not of different folders or without a folder', () => {
    const claims = [
      claim('a', 'Use bun for scripts, never npm', '/r1'),
      claim('b', 'Always use bun for scripts and never npm', '/r1'),
      claim('c', 'Use bun for scripts, never npm', '/r2'),
      claim('d', 'Use bun for scripts, never npm'),
      claim('e', 'unrelated words entirely', '/r1'),
    ];
    expect([...repeatedInFolder(claims)]).toEqual(['a', 'b']);
  });
});
