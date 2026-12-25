import { expect, it } from 'bun:test';
import path from 'node:path';
import { readJsonSync } from '../../../shared/node/json.js';
import { toolWords } from '../../../shared/chat/toolWords.js';
import { toolUseEvent } from './steps.js';
import { TOOLS, toolsFor } from './tools/index.js';

type Words = { connectors: { tool: string; did: string; doing: string }[] };
const { connectors } = readJsonSync<Words>(path.join(import.meta.dir, '../../../shared/fixtures/work-words.json'), {
  connectors: [],
});

it('says what the tool of a connector did in plain words', () => {
  expect(connectors.length).toBeGreaterThan(0);
  for (const { tool, did, doing } of connectors) {
    expect(toolUseEvent('t', tool, {}, 1)).toMatchObject({ name: tool, summary: did, doing });
    expect(did + doing).not.toContain('_');
  }
  expect(toolUseEvent('t', 'Read', { file_path: 'a_b.ts' }, 1)).not.toHaveProperty('doing');
});

it("has words for each of Mekk's own tools", () => {
  const kinds = ['task', 'review', 'recap', 'look'] as Parameters<typeof toolsFor>[0][];
  const all = [...TOOLS, ...toolsFor(true, true), ...kinds.flatMap((k) => toolsFor(k, true))];
  for (const { name } of all) expect(toolWords(`mcp__agentview__${name}`)?.did, name).not.toStartWith('Used ');
});
