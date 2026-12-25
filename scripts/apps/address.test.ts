import { expect, test } from 'bun:test';
import { local, testPort, testSerial } from './address';
import { adb } from './emulator';
import { macBridge } from './mac';
import { phoneBridge } from './phone';
import { setState } from './stub';

test('the live server, the live hub and the installed app are refused', async () => {
  expect(() => testPort(7777)).toThrow('the live server');
  expect(() => local(7790)).toThrow('the live hub');
  expect(() => testPort(7778)).toThrow("the installed app's bridge");
  for (const port of [0, 70_000, Number.NaN]) expect(() => testPort(port)).toThrow('not a port');
  expect(local(50_123)).toBe('http://127.0.0.1:50123');
  // What reaches an app or the stub asks first, also with a port from a damaged file.
  expect(() => macBridge(7778, 'state')).toThrow('refusing');
  await expect(phoneBridge(7777, 'read')).rejects.toThrow('refusing');
  await expect(setState(7777, 'chat idle')).rejects.toThrow('refusing');
});

test('a real phone is refused', () => {
  for (const serial of ['28021JEGR01234', '100.90.1.2:5555', 'localhost:5555', 'emulator-5556 -s x', ''])
    expect(() => adb(serial, ['shell', 'true'])).toThrow('never a phone');
  expect(testSerial('emulator-5556')).toBe('emulator-5556');
});
