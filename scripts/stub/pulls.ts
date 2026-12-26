// The stub's pull requests: #6 has a failed check and a long review, #8 passes and #9 has no checks.
import { fixPrompt, openPrompt } from '../../server/src/integrations/github';
import type { CheckState, PullRequest, PullRequestDetail } from '../../shared/protocol';

const HOUR = 3_600_000;
const oid = (hash: string) => hash.padEnd(40, '0');
const RUN = 'https://github.com/o/r/actions/runs/71/job';

const pull = (number: number, title: string, branch: string, checks: CheckState, hours: number): PullRequest => ({
  number,
  title,
  author: 'me',
  branch,
  draft: false,
  review: '',
  checks,
  updatedAt: new Date(Date.now() - hours * HOUR).toISOString(),
  url: `https://github.com/o/r/pull/${number}`,
  sha: oid('def5678'),
  additions: 12,
  deletions: 4,
  mine: true,
  reviewRequested: false,
  repo: '/repo',
});

export const pulls = (): PullRequest[] => [
  { ...pull(6, 'Test PR', 'fix-login', 'failure', 26), draft: true, review: 'CHANGES_REQUESTED' },
  pull(8, 'Speed up the e2e suite', 'fast-e2e', 'success', 1),
  { ...pull(9, 'Fix a typo in the readme', 'readme-typo', 'none', 50), author: 'grace', mine: false },
];

const DIFF = `diff --git a/e2e/wait.ts b/e2e/wait.ts
new file mode 100644
--- /dev/null
+++ b/e2e/wait.ts
@@ -0,0 +1,9 @@
+import type { Page } from './page';
+
+// Waits until the page has nothing left to load.
+export async function settled(page: Page, limit = 5000) {
+  const end = Date.now() + limit;
+  while (await page.loading()) {
+    if (Date.now() > end) throw new Error('The page never came to rest');
+  }
+}
diff --git a/e2e/login.spec.ts b/e2e/login.spec.ts
--- a/e2e/login.spec.ts
+++ b/e2e/login.spec.ts
@@ -1,6 +1,6 @@
 import { test } from './test';
-import { sleep } from './sleep';
+import { settled } from './wait';
 
 test('signs in', async ({ page }) => {
   await page.open('/login');
   await page.fill('name', 'ada');
@@ -41,7 +41,6 @@ test('signs in', async ({ page }) => {
   await page.click('Sign in');
-  await sleep(1000);
-  await sleep(1000);
+  await settled(page);
   await page.sees('Welcome back');
 });
-// TODO: a wrong password
+// A wrong password has its own test.
`;

const REVIEW = `The wait itself is right, but the unit test for it fails on a slow machine.

1. \`settled\` reads the clock before the first check, so a slow start uses up the limit.
2. The test sets a limit of 50 ms, which the build machine does not reach.
3. The error does not say which page was still loading.

What I would change:

- Start the clock after the first check
- Give the test a limit of 500 ms
- Put the page's address in the error

The rest looks good to me.`;

const DETAIL: PullRequestDetail = {
  sha: oid('def5678'),
  body: 'The suite waited for a fixed second after each click. It now waits for the page.\n\n- One helper for all waits\n- No fixed sleeps left',
  checks: [
    { name: 'lint', state: 'success', url: `${RUN}/1` },
    { name: 'unit tests', state: 'success', url: `${RUN}/2` },
    { name: 'e2e', state: 'success', url: `${RUN}/3` },
  ],
  reviews: [{ author: 'grace', state: 'APPROVED', body: 'Much faster here too', at: '' }],
  files: [
    { path: 'e2e/wait.ts', additions: 9, deletions: 0 },
    { path: 'e2e/login.spec.ts', additions: 3, deletions: 4 },
    { path: 'e2e/login.png', additions: 0, deletions: 0 },
  ],
  commits: [
    { oid: oid('abc1234'), message: 'Wait for the page', author: 'me' },
    { oid: oid('def5678'), message: 'Remove the fixed sleeps', author: 'me' },
  ],
  diff: DIFF,
};

const DETAILS: Record<number, PullRequestDetail> = {
  6: {
    ...DETAIL,
    checks: [
      { name: 'lint', state: 'success', url: `${RUN}/1` },
      { name: 'unit tests', state: 'failure', url: `${RUN}/2` },
      { name: 'e2e', state: 'pending', url: `${RUN}/3` },
    ],
    reviews: [
      { author: 'grace', state: 'CHANGES_REQUESTED', body: REVIEW, at: '' },
      { author: 'linus', state: 'APPROVED', body: '', at: '' },
    ],
  },
  8: DETAIL,
  9: { ...DETAIL, body: '', checks: [], reviews: [] },
};

// #9 gets a commit when you approve or merge it the first time, so the page has something new to read.
let pushed = false;
const later = (d: PullRequestDetail): PullRequestDetail => ({
  ...d,
  sha: oid('fed9876'),
  commits: [...d.commits, { oid: oid('fed9876'), message: 'Wait twice as long', author: 'grace' }],
  diff: d.diff.replace('limit = 5000', 'limit = 10000'),
});

export const pullDetail = (n: number) => (n === 9 && pushed ? later(DETAILS[n]) : DETAILS[n]);

// Approve and Merge answer as the server does: only for the newest commit.
export function pullAct(method: string, path: string, body: string) {
  const [, id, action] = /^\/api\/gh\/pr\/(\d+)\/(review|merge)$/.exec(path) ?? [];
  const n = Number(id);
  if (method !== 'POST' || !DETAILS[n]) return null;
  const { event, sha } = JSON.parse(body || '{}') as { event?: string; sha?: string };
  if (action === 'review' && event !== 'approve') return { body: { ok: true }, status: 200 };
  if (n === 9) pushed = true;
  if (sha === pullDetail(n).sha) return { body: { ok: true }, status: 200 };
  const done = action === 'merge' ? 'merged' : 'approved';
  return { body: { error: `Nothing was ${done}: there are commits you have not read` }, status: 500 };
}

const LOG = `wait.test.ts > settled > waits for a slow page
Error: The page never came to rest
    at settled (e2e/wait.ts:7:39)
    at e2e/wait.test.ts:12:9

1 failed, 41 passed
Process completed with exit code 1.`;

// The answer to `fix` and `open`: the folder and the prompt of a chat, as the server writes it.
export function pullFix(method: string, path: string, body: string) {
  const [, n, action] = /^\/api\/gh\/pr\/(\d+)\/(fix|open)$/.exec(path) ?? [];
  const pr = pulls().find((p) => p.number === Number(n));
  if (method !== 'POST' || !pr) return null;
  if (action === 'open') return { cwd: `/repo-${pr.branch}`, text: openPrompt(pr) };
  const { name } = JSON.parse(body || '{}') as { name?: string };
  return { cwd: `/repo-${pr.branch}`, text: fixPrompt(pr, name ?? '', LOG) };
}
