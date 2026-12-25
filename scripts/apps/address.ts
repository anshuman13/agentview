// The only addresses these tools talk to: a port of this Mac that is not a live one, and an emulator.
import net from 'node:net';

const LIVE: Record<number, string> = {
  7777: 'the live server',
  7790: 'the live hub',
  7778: "the installed app's bridge",
};

export function testPort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`refusing port ${port}: not a port`);
  if (LIVE[port]) throw new Error(`refusing port ${port}: that is ${LIVE[port]}`);
  return port;
}

export const local = (port: number) => `http://127.0.0.1:${testPort(port)}`;

// adb names a real phone by its serial number or its network address.
export function testSerial(serial: string): string {
  if (!/^emulator-\d+$/.test(serial)) throw new Error(`refusing ${serial}: only an emulator is used, never a phone`);
  return serial;
}

export function isFree(port: number): Promise<boolean> {
  return new Promise((done) => {
    const server = net.createServer();
    server.once('error', () => done(false));
    server.listen(port, '127.0.0.1', () => server.close(() => done(true)));
  });
}

export function freePort(): Promise<number> {
  return new Promise((done, failed) => {
    const server = net.createServer();
    server.once('error', failed);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => done(testPort(port)));
    });
  });
}
