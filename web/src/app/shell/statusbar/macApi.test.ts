import { expect, test } from 'bun:test';
import { thisComputer } from './macApi';

const labrat = 'http://labrat.netbird.cloud:7777';
const mac = { name: 'MacBook', url: 'http://macbook.netbird.cloud:7777', running: 0 };

test('the desktop window offers its own computer when the connected Mac lists none', () => {
  expect(thisComputer(labrat, [], true)).toEqual([
    { name: 'This computer', url: 'http://localhost:7777', running: 0, self: true },
  ]);
  expect(thisComputer(labrat, [{ ...mac, self: false }], true)).toHaveLength(1);
});

test('no second row when it is listed, already connected, or not the desktop window', () => {
  expect(thisComputer(labrat, [{ ...mac, self: true }], true)).toEqual([]);
  expect(thisComputer('http://localhost:7777', [], true)).toEqual([]);
  expect(thisComputer(labrat, [], false)).toEqual([]);
});
