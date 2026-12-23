// Opens adb port 5555 on the phone again after it restarted, so new phone builds install over adb.
//   bun scripts/phone-adb.ts <ip:port>                          (from the phone's Wireless debugging page)
//   bun scripts/phone-adb.ts <ip:port> <pairing ip:port> <code>  (from "Pair device with pairing code")
import { adb, openPort } from '../server/src/integrations/appUpdate/phoneInstall.js';
import { loadSettings } from '../server/src/settings.js';

const [address, pairing, code] = process.argv.slice(2);
if (!address || Boolean(pairing) !== Boolean(code)) {
  console.error('usage: bun scripts/phone-adb.ts <ip:port> [<pairing ip:port> <code>]');
  process.exit(2);
}
const problem = await openPort(adb, {
  address,
  pair: pairing && code ? { address: pairing, code } : undefined,
  phone: loadSettings().phoneAddress,
});
console.log(problem ?? 'Port 5555 is open. A waiting phone build installs within an hour.');
process.exit(problem ? 1 : 0);
