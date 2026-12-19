import { describe, expect, it } from 'bun:test';
import { ASK_DEFAULTS, askSettings } from './settings.js';

describe('ask settings', () => {
  it('uses the defaults when the section is missing', () => {
    expect(askSettings({ ask: {} })).toEqual({ port: 7791, model: 'haiku', perHour: 60 });
    expect(askSettings({} as never)).toEqual(ASK_DEFAULTS);
  });

  it('keeps valid values, and port 0 turns the endpoint off', () => {
    expect(askSettings({ ask: { port: 0, model: 'sonnet', perHour: 5 } })).toEqual({
      port: 0,
      model: 'sonnet',
      perHour: 5,
    });
  });

  it('falls back per field for bad values', () => {
    const bad = { port: '7791', model: '  ', perHour: -3 } as never;
    expect(askSettings({ ask: bad })).toEqual(ASK_DEFAULTS);
    expect(askSettings({ ask: { port: 70000, perHour: 1.5 } })).toEqual(ASK_DEFAULTS);
    expect(askSettings({ ask: 'x' as never })).toEqual(ASK_DEFAULTS);
  });
});
