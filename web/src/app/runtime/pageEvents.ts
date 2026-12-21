import type { ChatEvent } from '../../../../shared/protocol';

export function mergeTail(held: ChatEvent[], heldEarlier: number, tail: ChatEvent[], earlier: number) {
  const at = tail.length ? held.findIndex((e) => e.id === tail[0].id) : -1;
  const kept = at >= 0 && heldEarlier + at === earlier ? held.slice(0, at) : [];
  return { events: [...kept, ...tail], earlier: Math.max(0, earlier - kept.length) };
}

export function initPage(held: ChatEvent[], heldEarlier: number, same: boolean, events: ChatEvent[], earlier?: number) {
  return same && earlier !== undefined
    ? mergeTail(held, heldEarlier, events, earlier)
    : { events, earlier: earlier ?? 0 };
}

export function trimHeld(events: ChatEvent[], earlier: number, max: number, keep: number) {
  if (events.length <= max || keep >= events.length) return { events, earlier };
  return { events: events.slice(-keep), earlier: earlier + events.length - keep };
}

export function isBeforePage(held: ChatEvent[], earlier: number, e: ChatEvent) {
  return earlier > 0 && held.length > 0 && e.at < held[0].at;
}

export function prependPage(held: ChatEvent[], first: string, page: ChatEvent[], earlier: number) {
  return held[0]?.id === first ? { events: [...page, ...held], earlier } : null;
}
