import { errText } from '../../shared/util.js';

export function log(area: string, message: string, err?: unknown) {
  console.error(`${new Date().toISOString()} [${area}] ${message}${err === undefined ? '' : `: ${errText(err)}`}`);
}
