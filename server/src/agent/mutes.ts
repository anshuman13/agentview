import { rootOf } from '../../../shared/chat/subChats.js';
import { listLinks } from './subChats.js';
import { idList } from './idList.js';

const store = idList('mutes.json');

export const listMutes = store.list;
export const mute = store.add;
export const unmute = store.drop;
export const mutesRoute = store.route;

// A muted chat sends nothing, also from a session it went on in. The lists still show that it needs you.
export async function isMuted(sessionId: string) {
  const mutes = await listMutes();
  if (!mutes.length) return false;
  const links = await listLinks();
  const root = rootOf(links, sessionId);
  return mutes.some((id) => rootOf(links, id) === root);
}
