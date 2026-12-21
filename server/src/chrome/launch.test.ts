import { describe, expect, it } from 'bun:test';
import { relayStatus } from './launch.js';

describe('relay status', () => {
  it('maps errors from Chrome itself', async () => {
    expect(await relayStatus(new Error('Expected 101 status code: 404'))).toBe(404);
    expect(await relayStatus(new Error('Expected 101 status code: 403'))).toBe(403);
    expect(await relayStatus(new Error('Opening Chrome timed out'))).toBe(504);
    expect(await relayStatus(new Error('something else'))).toBe(502);
  });
});
