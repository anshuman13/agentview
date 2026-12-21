import { describe, expect, it } from 'bun:test';
import { voiceEnded, voiceResumes } from './voiceLogic';

const base = { error: null, heard: false, ms: 5000, mac: false, stopped: false };

describe('voiceEnded', () => {
  it('puts error rules before the no-error rules', () => {
    expect(voiceEnded({ ...base, error: 'no-speech', ms: 400, stopped: true })).toBe('No speech heard');
  });
});

describe('voiceResumes', () => {
  const on = { error: null, stopped: false, quick: 0 };

  it('keeps listening after a pause, a silence timeout or an interruption', () => {
    expect(voiceResumes(on)).toBe(true);
    expect(voiceResumes({ ...on, error: 'no-speech' })).toBe(true);
    expect(voiceResumes({ ...on, error: 'aborted' })).toBe(true);
    expect(voiceResumes({ ...on, error: 'network' })).toBe(true);
  });

  it('ends on an error a restart cannot fix', () => {
    for (const error of ['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'])
      expect(voiceResumes({ ...on, error })).toBe(false);
  });

  it('gives up after three sessions in a row that ended right away', () => {
    expect(voiceResumes({ ...on, quick: 2 })).toBe(true);
    expect(voiceResumes({ ...on, quick: 3 })).toBe(false);
  });
});
