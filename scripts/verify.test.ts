import { describe, expect, it } from 'bun:test';
import { failingLines } from './verifyOutput.js';
import { plan } from './verifyPlan.js';

const KT = 'app/src/main/kotlin/no/pradhan/agentview/nativeapp';
const KT_TEST = 'android/app/src/test/kotlin/no/pradhan/agentview/nativeapp';
const REPO: Record<string, string> = {
  'server/src/a.ts': "import { u } from '../../shared/u.js';",
  'server/src/a.test.ts': "import { a } from './a.js';",
  'server/src/lonely.ts': '',
  'shared/u.ts': '',
  'shared/u.test.ts': "import { u } from './u';\nimport cases from './fixtures/outline.json';",
  'shared/folderSize.test.ts': '',
  'shared/fixtures/outline.json': '[]',
  'assistant/src/hub.ts': "import { u } from '../../shared/u.js';",
  'assistant/src/hub.test.ts': "await import('./hub.js');",
  'scripts/job.sh': '',
  'scripts/job.test.ts': "run('job.sh')",
  'desktop/app/src/hub/ask/tests.rs': 'fixture("outline")',
  'desktop/app/src/chat/find.rs': '',
  'desktop/app/src/chat/find.js': '',
  'scripts/find.test.ts': "run('chat/find.js')",
  'desktop/hubstore/src/db.rs': '',
  [`${KT_TEST}/chat/OutlineTest.kt`]: 'class OutlineTest { File("../../shared/fixtures/outline.json") }',
  [`${KT_TEST}/ui/RulesTest.kt`]: 'class RulesTest { File("src/main/kotlin") }',
};
const repo = { files: Object.keys(REPO), read: (f: string) => REPO[f] };
const run = (...changed: string[]) =>
  Object.fromEntries(
    plan(changed, repo).map((c) => [
      c.name,
      c.cmd.join(' ').replace(/^bun test (--parallel )?--timeout \d+ |^.*testDebugUnitTest /, ''),
    ]),
  );
const names = (...changed: string[]) => Object.keys(run(...changed));

describe('plan', () => {
  it('runs the tests that reach a changed file, in the server and the hub', () => {
    const checks = run('shared/u.ts');
    expect(Object.keys(checks)).toEqual([
      'format',
      'lint',
      'types server',
      'types shared',
      'types assistant',
      'tests',
      'tests assistant',
    ]);
    expect(checks.tests.split(' ').sort()).toEqual([
      './server/src/a.test.ts',
      './shared/folderSize.test.ts',
      './shared/u.test.ts',
    ]);
    expect(checks['tests assistant']).toBe('./src/hub.test.ts');
    expect(names('server/src/a.ts')).toEqual(['format', 'lint', 'types server', 'tests']);
  });

  it('runs a whole area when no test reaches the file', () => {
    expect(run('server/src/lonely.ts').tests).toContain('./server ');
    expect(run('scripts/job.sh')).toEqual({ tests: './scripts/job.test.ts' });
  });

  it('runs no whole area for a file that was moved or deleted', () => {
    expect(run('server/src/gone.ts').tests).toBe('./shared/folderSize.test.ts');
  });

  it('runs a shared fixture in every app that reads it', () => {
    const checks = run('shared/fixtures/outline.json');
    expect(checks.tests).toContain('./shared/u.test.ts');
    expect(checks['rust tests']).toEndWith('-p agentview-desktop -- hub::');
    expect(checks.android).toBe('--tests no.pradhan.agentview.nativeapp.chat.OutlineTest');
  });

  it('runs the touched Rust modules', () => {
    expect(run('desktop/app/src/chat/find.rs')['rust tests']).toEndWith('-- chat:: shell::wake');
    expect(run('desktop/hubstore/src/db.rs')['rust tests']).toEndWith('-p hubstore');
    expect(run('desktop/Cargo.toml')['rust tests']).not.toContain('-p');
    // A script the app embeds, with a test of its own.
    expect(run('desktop/app/src/chat/find.js').tests).toBe('./scripts/find.test.ts');
  });

  it('runs the nearest Android package that has tests, and the tests that read the sources', () => {
    expect(run(`android/${KT}/chat/composer/Box.kt`).android).toBe(
      '--tests no.pradhan.agentview.nativeapp.chat.* --tests no.pradhan.agentview.nativeapp.ui.RulesTest',
    );
    expect(run('android/app/src/main/AndroidManifest.xml').android).not.toContain('--tests');
  });

  it('runs every TypeScript check for a file without a rule, and nothing for docs', () => {
    expect(names('new.thing')).toEqual(names('package.json'));
    expect(names('package.json')).toHaveLength(7);
    expect(names('docs/macs.md', 'README.md')).toEqual([]);
  });
});

it('keeps only the lines that say what failed', () => {
  expect(
    failingLines('a.test.ts:\n(pass) fine\n\nb.test.ts:\n\u001b[31m(fail)\u001b[0m adds up [1ms]\n 3 pass\n'),
  ).toEqual(['b.test.ts:', '(fail) adds up [1ms]']);
  expect(
    failingLines("test a ... ok\ntest b ... FAILED\nthread 'b' (7) panicked at app/src/b.rs:3:5:\nnot two\nnote: x"),
  ).toEqual(['test b ... FAILED', "thread 'b' (7) panicked at app/src/b.rs:3:5:", 'not two']);
  expect(failingLines('something odd\nhappened')).toEqual(['something odd', 'happened']);
});
