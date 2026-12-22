import { expect, it } from 'bun:test';
import { reachable } from './macs.js';

it('skips a peer that is still connecting and asks connected and idle ones', () => {
  expect(['Connected', 'Idle', undefined, 'Connecting'].map((status) => reachable({ status }))).toEqual([
    true,
    true,
    true,
    false,
  ]);
});
