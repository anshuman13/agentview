import { idList } from '../../idList.js';

const store = idList('pins.json');

export const listPins = store.list;
export const pin = store.add;
export const unpin = store.drop;
export const pinsRoute = store.route;
