// biome-ignore-all lint/suspicious/noTemplateCurlyInString: VS Code snippet bodies use ${1:x}
import { expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { projectSnippets } from './snippets.js';

it('reads .vscode/*.code-snippets with comments, prefix lists and scopes', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'snip-'));
  try {
    expect(projectSnippets(dir)).toEqual({ snippets: [] });
    mkdirSync(path.join(dir, '.vscode'));
    writeFileSync(
      path.join(dir, '.vscode/a.code-snippets'),
      `{
        // a comment
        "Log": { "prefix": ["lg", "logx"], "body": ["console.log($1);", "$0"], "scope": "typescript, javascript", },
        "Bad": { "body": "no prefix" },
        "Note": { "prefix": "note", "body": "NOTE: \${1:text}", "description": "A note" },
      }`,
    );
    writeFileSync(path.join(dir, '.vscode/settings.json'), '{}');
    expect(projectSnippets(dir).snippets).toEqual([
      { name: 'Log', prefix: ['lg', 'logx'], body: 'console.log($1);\n$0', scope: ['typescript', 'javascript'] },
      { name: 'Note', prefix: ['note'], body: 'NOTE: ${1:text}', description: 'A note' },
    ]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
