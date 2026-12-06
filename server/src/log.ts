import { errText } from '../../shared/util.js';

// One line per event on stderr, which goes to the host log: ISO time, area, message and the error if there is one.
export function log(area: string, message: string, err?: unknown) {
  console.error(`${new Date().toISOString()} [${area}] ${message}${err === undefined ? '' : `: ${errText(err)}`}`);
}
