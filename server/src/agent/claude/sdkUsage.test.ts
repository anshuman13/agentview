import { PassThrough } from 'node:stream';
import { query, type Query, type SpawnedProcess } from '@anthropic-ai/claude-agent-sdk';
import { expect, test } from 'bun:test';

// PROV-09: live usage (verifyLimit, loadUsage) rides on an experimental SDK method that fails quietly when it goes away.
const METHOD = 'usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET' satisfies keyof Query;

// A fake process stands in for the CLI, so building the query starts nothing.
function fakeProcess(): SpawnedProcess {
  return {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    killed: false,
    exitCode: null,
    kill: () => true,
    on: () => undefined,
    once: () => undefined,
    off: () => undefined,
  } as SpawnedProcess;
}

test('the installed SDK query still has the usage method', () => {
  let spawned = 0;
  const q = query({
    prompt: (async function* () {
      // no messages: the test only builds the query
    })(),
    options: {
      spawnClaudeCodeProcess: () => {
        spawned++;
        return fakeProcess();
      },
    },
  });
  try {
    expect(typeof (Object.getPrototypeOf(q) as Record<string, unknown>)[METHOD]).toBe('function');
    expect(spawned).toBeLessThanOrEqual(1);
  } finally {
    q.close();
  }
});
