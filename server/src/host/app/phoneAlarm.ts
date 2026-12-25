import type { HostRequest } from '../protocol.js';
import { apis } from '../state.js';
import { answers } from './answers.js';

export const ALARM_WAIT_MS = 20_000;

type Result = Extract<HostRequest, { op: 'alarm_result' }>;

const { ask, answer } = answers<Result>(ALARM_WAIT_MS);
export const alarmResult = answer;

const NO_PHONE = 'No phone connected: tell the user to open Mekk on the phone';

const text = (r: Result) => {
  if (r.ok && r.notified) return 'Sent to the phone as a notification: the user taps it to set the alarm';
  if (r.ok)
    return r.weekday
      ? `Set on the phone for ${r.weekday}; it repeats weekly until the user deletes it`
      : 'Set on the phone';
  return r.error === 'no phone' ? NO_PHONE : `Not set on the phone: ${r.error}`;
};

export async function phoneAlarm(a: { time: string; day?: string; label?: string }) {
  const [send] = apis;
  if (!send) return NO_PHONE;
  const r = await ask((id) => send({ alarm: { id, ...a } }));
  return r ? text(r) : 'The phone did not answer: ask the user to check their alarms';
}
