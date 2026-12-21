import { each } from '../testEach';
import { describe, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { groupSessions, linkOlder, rootOf, rowSessions, searchHitRows, subChatLabel } from './subChats';

const fx = JSON.parse(readFileSync(new URL('../fixtures/sub-chats.json', import.meta.url), 'utf8'));

describe('sub-chats', () => {
  each('rootOf', fx.rootOf, (c) => expect(rootOf(c.links, c.id)).toBe(c.expected));
  each('subChatLabel', fx.subChatLabel, (c) => expect(subChatLabel(c.count, c.allBuild)).toBe(c.expected));
  each('groupSessions', fx.groupSessions, (c) =>
    expect(groupSessions(c.saved, c.open).map((r) => ({ ...r, root: r.root.sessionId }))).toEqual(c.expected),
  );
  each('subChatLabel', fx.subChatLabelBuilds, (c) =>
    expect(subChatLabel(c.count, c.allBuild, c.builds)).toBe(c.expected),
  );
  each('groupSessions', fx.groupSpawned, (c) =>
    expect(groupSessions(c.saved, c.open).map((r) => ({ ...r, root: r.root.sessionId }))).toEqual(c.expected),
  );
  each('needs rows', fx.needsRows, (c) =>
    expect(
      groupSessions(c.saved, c.open)
        .filter((r) => rowSessions(r).some((id) => c.needs.includes(id)))
        .map((r) => r.root.sessionId),
    ).toEqual(c.expected),
  );
  each('searchHitRows', fx.searchHitRows, (c) => expect(searchHitRows(c.hits)).toEqual(c.expected));
  each('linkOlder', fx.linkOlder, (c) => expect(linkOlder(c.sessions, c.links, c.runs)).toEqual(c.expected));
});
