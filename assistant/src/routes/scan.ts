import type { Database } from 'bun:sqlite';
import { errText } from '../../../shared/util.js';
import { gmailScan } from '../calendar/gmail.js';
import type { Scanner } from '../core/scan.js';
import { doneCheckScan } from '../jobs/doneCheck.js';
import { slackScan } from '../slack/slack.js';
import { send, type Routes } from './http.js';

export const SCANNERS: Record<string, Scanner> = {
  slack: slackScan,
  gmail: gmailScan,
  'donecheck:work': doneCheckScan('work'),
  'donecheck:personal': doneCheckScan('personal'),
};

// Runs one scan now, outside its slots; a scan already running is joined, not doubled.
export function scanRoutes(scanners = SCANNERS): Routes {
  return {
    'POST /scan': async ({ res, url, getDb }) => {
      const name = url.searchParams.get('name') ?? '';
      const s = Object.hasOwn(scanners, name) ? scanners[name] : null;
      if (!s) return send(res, 400, { error: 'Unknown scan' });
      const dry = url.searchParams.get('dry') === '1';
      const blocked = await refusal(name, s, getDb, dry);
      if (blocked) return send(res, blocked.status, { error: blocked.error });
      try {
        send(res, 200, dry && s.dry ? { dry: await s.dry(getDb()) } : { counts: await s.run(getDb()) });
      } catch (err) {
        send(res, 502, { error: errText(err) });
      }
    },
  };
}

// Why a known scan cannot run now, checked in order: not set up, paused at the usage limit, or no dry run to offer.
async function refusal(name: string, s: Scanner, getDb: () => Database, dry: boolean) {
  if (!s.setUp()) return { status: 409, error: `${name} is not set up` };
  if (await s.paused(getDb())) return { status: 409, error: `${name} scans are paused at the Claude usage limit` };
  if (dry && !s.dry) return { status: 400, error: `${name} has no dry run` };
  return null;
}
