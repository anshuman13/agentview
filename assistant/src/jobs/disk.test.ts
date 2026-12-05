import { expect, test } from 'bun:test';
import { largest } from './disk.js';

test('largest lists the biggest folders in GB and skips small ones', () => {
  const lines = ['2097152\t/a', '50\t/tiny', '10485760\t/b', '524288\t/c', ''].join('\n');
  expect(largest(lines, 2)).toEqual(['10.0 GB  /b', '2.0 GB  /a']);
  expect(largest(lines, 5)).toEqual(['10.0 GB  /b', '2.0 GB  /a', '0.5 GB  /c']);
});
