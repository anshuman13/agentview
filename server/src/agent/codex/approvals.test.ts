import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { askFor, policyFor, readOnlyCommand, unwrapShell } from './approvals.js';
import type { FileUpdateChange } from './protocol.js';

describe('policyFor', () => {
  it('asks for edits and untrusted commands by default, never asks in Auto, and only reads in Plan', () => {
    expect(policyFor('default')).toMatchObject({
      approvalPolicy: 'untrusted',
      sandbox: 'workspace-write',
      sandboxPolicy: { type: 'workspaceWrite' },
    });
    expect(policyFor('auto')).toMatchObject({
      approvalPolicy: 'never',
      sandbox: 'workspace-write',
      sandboxPolicy: { type: 'workspaceWrite' },
    });
    expect(policyFor('plan')).toMatchObject({
      approvalPolicy: 'never',
      sandbox: 'read-only',
      sandboxPolicy: { type: 'readOnly' },
    });
    expect(policyFor('readOnly')).toMatchObject({ approvalPolicy: 'never', sandbox: 'read-only' });
  });
  it('turns network on in Auto only', () => {
    expect(policyFor('auto').sandboxPolicy).toMatchObject({ networkAccess: true });
    expect(policyFor('default').sandboxPolicy).toMatchObject({ networkAccess: false });
  });
  it('makes the git folders writable in the workspace modes so commits work', () => {
    expect(policyFor('auto', ['/r/.git']).sandboxPolicy).toMatchObject({ writableRoots: ['/r/.git'] });
    expect(policyFor('default', ['/r/.git']).sandboxPolicy).toMatchObject({ writableRoots: ['/r/.git'] });
    expect(policyFor('readOnly', ['/r/.git']).sandboxPolicy).toEqual({ type: 'readOnly', networkAccess: false });
  });
});

describe('readOnlyCommand', () => {
  it('unwraps the login shell Codex runs commands in', () => {
    expect(unwrapShell("/bin/zsh -lc 'git status'")).toBe('git status');
    expect(unwrapShell('/bin/zsh -lc ls')).toBe('ls');
    expect(unwrapShell('make build')).toBe('make build');
  });
  it('accepts reads on the list, piped into other reads', () => {
    for (const c of [
      '/bin/zsh -lc ls',
      "/bin/zsh -lc 'git status'",
      "/bin/zsh -lc 'git diff --stat'",
      `/bin/zsh -lc "rg -n 'a|b' src | head -20"`,
      '/bin/zsh -lc "sed -n \'1,40p\' a.ts"',
      'cat *.md',
      '/bin/zsh -lc "nl -ba f | sed -n \'1,20p\'"',
      "find . -name '*.ts'",
      "/bin/zsh -lc 'git status && git log -1'",
      'pwd || ls',
      'rg --files src',
    ])
      expect(readOnlyCommand(c)).toBe(true);
  });
  it('refuses writers, redirects, substitutions and risky flags', () => {
    for (const c of [
      'touch x',
      "/bin/zsh -lc 'cat a > b'",
      "/bin/zsh -lc 'ls; rm x'",
      'ls && rm x',
      'cat $(ls)',
      'ls | xargs rm',
      "sed -i '' s/a/b/ f",
      "sed -n '1w out' f",
      'git commit -m x',
      'git diff --output=x',
      'rg --pre sh x',
      'ls |',
      'find . -delete',
      "find . -name '*.ts' -exec rm {} +",
      'find . -execdir rm x',
      'find . -fprint out',
      'ls > x',
      'ls &',
      'ls & rm x',
      'ls &&',
      'ls || rm x',
    ])
      expect(readOnlyCommand(c)).toBe(false);
  });
});

type FilesCase = { name: string; changes?: FileUpdateChange[]; tool: string; input: Record<string, unknown> };

describe('a request to change files', () => {
  const cases: FilesCase[] = JSON.parse(
    readFileSync(new URL('../../../../shared/fixtures/edit-files.json', import.meta.url), 'utf8'),
  );
  for (const c of cases.filter((x) => x.changes))
    it(c.name, () => {
      const ask = askFor('item/fileChange/requestApproval', { itemId: 'i' }, new Map([['i', c.changes ?? []]]));
      expect({ tool: ask.tool, input: ask.input }).toEqual({ tool: c.tool, input: c.input });
    });
});
