import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import type { DeployJob, DeployVersion } from '../../../shared/protocol.js';

const root = mkdtempSync(path.join(os.tmpdir(), 'deploy-'));
mkdirSync(path.join(root, '.deploy'));
writeFileSync(
  path.join(root, '.deploy', 'app.yaml'),
  'project: shop\nenvironments:\n  - name: shop/prod\n  - name: shop/test\n',
);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const sha = (c: string) => c.repeat(40);
const [OLD, MAIN, NEWER, BRANCH] = [sha('a'), sha('b'), sha('c'), sha('d')];
let main = MAIN;
// What was created on the stubbed GitHub.
let sent: { ref: string; environment: string }[] = [];

const commit = (oid: string) => ({
  oid,
  messageHeadline: `Change ${oid[0]}`,
  statusCheckRollup: {
    state: 'FAILURE',
    contexts: {
      totalCount: 2,
      nodes: [
        { name: 'Types', status: 'COMPLETED', conclusion: 'FAILURE' },
        { context: 'lint', state: 'SUCCESS' },
      ],
    },
  },
});

function graphql(args: string[]) {
  const given = (k: string) => args.find((a) => a.startsWith(`${k}=`))?.slice(k.length + 1) ?? '';
  const defaultBranchRef = { name: 'main', target: commit(main) };
  if (given('query').includes('deployments(')) {
    const nodes = [
      {
        databaseId: 1,
        commitOid: OLD,
        commit: { messageHeadline: 'Change a' },
        ref: null,
        createdAt: '',
        creator: null,
        latestStatus: { state: 'SUCCESS', description: '', logUrl: '' },
      },
    ];
    return { data: { repository: { defaultBranchRef, e0: { nodes }, e1: { nodes } } } };
  }
  const branches: Record<string, string> = { main, 'feature/search': BRANCH };
  const branch = branches[given('ref')];
  const known = [OLD, MAIN, NEWER, BRANCH].find((s) => s === given('ref'));
  return {
    data: {
      repository: {
        defaultBranchRef,
        branch: branch ? { target: commit(branch) } : null,
        object: known ? commit(known) : null,
      },
    },
  };
}

function compared(route: string) {
  const [from, to] = route.split('/compare/')[1].split('...');
  const order = [OLD, MAIN, NEWER];
  // The branch left main at its first commit.
  const count = to === BRANCH || from === BRANCH ? 1 : order.indexOf(to) - order.indexOf(from);
  return { count, lost: from === BRANCH ? 1 : 0, changes: [{ title: `Change ${to[0]}`, by: 'ada', at: '' }] };
}

const realModule = { ...(await import('../../../shared/node/exec.js')) };
// Bun keeps a module mock for every later test file, so the real module goes back after this one.
afterAll(() => vi.mock('../../../shared/node/exec.js', () => realModule));
vi.mock('../../../shared/node/exec.js', () => ({
  ...realModule,
  exec: async (cmd: string, args: string[], opts: { input?: string }) => {
    const answer = () => {
      if (cmd === 'git') return args[0] === 'remote' ? 'git@github.com:o/shop.git' : root;
      if (args[1] === 'graphql') return graphql(args);
      if (args[1].includes('/compare/')) return compared(args[1]);
      const body = JSON.parse(opts.input ?? '{}');
      sent.push({ ref: body.ref, environment: body.environment });
      return { id: 5, sha: body.ref };
    };
    const out = answer();
    return { stdout: typeof out === 'string' ? out : JSON.stringify(out), stderr: '' };
  },
}));

const { deployRoute } = await import('./deploy.js');
const { checksText, isProduction } = await import('./deployVersion.js');

const get = (route: string) =>
  deployRoute(root, 'GET', new URL(`http://x/api/deploy/${route}`), async () => '') as Promise<DeployVersion>;
const run = (env: string, ref: string, seen?: string) =>
  deployRoute(root, 'POST', new URL('http://x/api/deploy/run'), async () =>
    JSON.stringify({ app: 'shop', env: `shop/${env}`, ref, sha: seen }),
  ) as Promise<DeployJob>;

describe('a deploy', () => {
  beforeEach(() => {
    main = MAIN;
    sent = [];
  });

  it('sends the main of GitHub that the question showed', async () => {
    const v = await get('version?app=shop&env=shop/prod');
    expect(v).toMatchObject({ ref: 'main', sha: MAIN, question: 'Deploy 1 change to prod?' });
    expect(v.detail).toBe(
      'This puts 1 change of main on prod. The newest is "Change b". It replaces "Change a". 1 of 2 checks failed: Types. Customers get it.',
    );
    await run('prod', v.ref, v.sha);
    expect(sent).toEqual([{ ref: MAIN, environment: 'shop/prod' }]);
  });

  it('sends nothing when main moved while the question was open', async () => {
    const v = await get('version?app=shop&env=shop/prod');
    main = NEWER;
    for (const env of ['prod', 'test'])
      await expect(run(env, v.ref, v.sha)).rejects.toThrow(
        'Nothing was sent. main got 1 more change since you looked.',
      );
    // An older app sends the commit it showed, and nothing else.
    await expect(run('prod', MAIN)).rejects.toThrow('Nothing was sent. main got 1 more change since you looked.');
    expect(sent).toEqual([]);
  });

  it('takes only main to production', async () => {
    await expect(get('version?app=shop&env=shop/prod&ref=feature/search')).rejects.toThrow('Only main goes to prod.');
    await expect(run('prod', 'feature/search', BRANCH)).rejects.toThrow('Only main goes to prod.');
    await expect(run('prod', BRANCH)).rejects.toThrow('Only main goes to prod.');
    // An older app that asked for a typed name showed nothing.
    await expect(run('prod', 'main')).rejects.toThrow('Nothing was sent.');
    expect(sent).toEqual([]);
  });

  it('sends a typed branch to another place as it was shown', async () => {
    const v = await get('version?app=shop&env=shop/test&ref=feature/search');
    expect(v).toMatchObject({ ref: 'feature/search', sha: BRANCH });
    await run('test', v.ref, v.sha);
    await expect(run('test', v.ref, MAIN)).rejects.toThrow('Nothing was sent. feature/search');
    expect(sent).toEqual([{ ref: BRANCH, environment: 'shop/test' }]);
    await expect(get('version?app=shop&env=shop/test&ref=nope')).rejects.toThrow('Push it first');
  });
});

it('knows production by its name', () => {
  expect(['prod', 'prod:no', 'eu-production'].filter((l) => !isProduction(l))).toEqual([]);
  expect(['test', 'preprod', 'pre-prod', 'non_prod:no', 'staging'].filter(isProduction)).toEqual([]);
});

it('never says that checks passed when GitHub does not', () => {
  const nodes = [{ name: 'a', conclusion: 'SUCCESS' }];
  expect(checksText(null)).toBe('It has no checks.');
  expect(checksText({ state: 'SUCCESS', contexts: { totalCount: 4, nodes } })).toBe('All 4 checks passed.');
  expect(checksText({ state: 'FAILURE', contexts: { totalCount: 130, nodes } })).toBe('Not all of its checks passed.');
});
