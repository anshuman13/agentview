import { removeSession } from './bin.js';
import { idList } from '../../idList.js';
import { unmute } from '../../mutes.js';
import { forgetMarks } from './seen.js';

const store = idList('pins.json');

export const listPins = store.list;
export const pin = store.add;
export const unpin = store.drop;
export const pinsRoute = store.route;

// Deletes a chat for good. An archived one keeps its pin and its mute, so Restore puts it back as it was.
export const removeChat = async (id: string) => {
  await removeSession(id);
  await unpin(id);
  await unmute(id);
  await forgetMarks(id);
};
