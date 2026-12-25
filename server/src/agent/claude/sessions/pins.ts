import { removeSession } from './bin.js';
import { idList } from '../../idList.js';
import { unmute } from '../../mutes.js';
import { forgetMarks } from './seen.js';

const store = idList('pins.json');

export const listPins = store.list;
export const pin = store.add;
export const unpin = store.drop;
export const pinsRoute = store.route;

// A binned chat keeps its pin and its mute, so Restore puts it back as it was; a purged one loses them.
export const removeChat = async (id: string, purge: boolean) => {
  const r = await removeSession(id, purge);
  if (!r.purged) return r;
  await unpin(id);
  await unmute(id);
  await forgetMarks(id);
  return r;
};
