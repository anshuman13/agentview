import { expect } from 'bun:test';
import cases from '../fixtures/build-flow.json';
import { each } from '../testEach';
import type { ChatRun } from '../protocol';
import { buildFlow } from './flow';

each('buildFlow', cases, (c) =>
  expect(buildFlow(c.md, c.run as unknown as ChatRun, c.agents, 'asks' in c && Boolean(c.asks))).toEqual(
    c.want as never,
  ),
);
