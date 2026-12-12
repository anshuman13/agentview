import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import { commitMessage } from './commitMessage.js';
import { tempDir, tempRepo } from './testRepo.js';

function repo() {
  const r = tempRepo(tempDir(), ['init', '-q', '-b', 'main']);
  writeFileSync(path.join(r.dir, 'a.txt'), 'one\n');
  r.sh(['add', '.']);
  r.sh(['commit', '-q', '-m', 'Add a.txt']);
  return r;
}

describe('commitMessage', () => {
  it('sends the staged diff and trims the answer to one line', async () => {
    const r = repo();
    writeFileSync(path.join(r.dir, 'a.txt'), 'staged line\n');
    r.sh(['add', '.']);
    writeFileSync(path.join(r.dir, 'a.txt'), 'unstaged line\n');
    const prompts: string[] = [];
    const ask = async (prompt: string) => {
      prompts.push(prompt);
      return '  "Change a.txt."\n\nA body that is dropped';
    };
    expect(await commitMessage(r.dir, ask)).toEqual({ message: 'Change a.txt' });
    expect(prompts[0]).toContain('+staged line');
    expect(prompts[0]).not.toContain('unstaged line');
    expect(prompts[0]).toContain('Add a.txt');
  });

  it('falls back to the unstaged diff', async () => {
    const r = repo();
    writeFileSync(path.join(r.dir, 'a.txt'), 'unstaged line\n');
    let prompt = '';
    await commitMessage(r.dir, async (p) => {
      prompt = p;
      return 'Edit a.txt';
    });
    expect(prompt).toContain('+unstaged line');
  });

  it('refuses an empty diff and an empty answer', async () => {
    const r = repo();
    await expect(commitMessage(r.dir, async () => 'x')).rejects.toThrow('Nothing to describe');
    writeFileSync(path.join(r.dir, 'a.txt'), 'two\n');
    await expect(commitMessage(r.dir, async () => '  \n')).rejects.toThrow('No message came back');
  });
});
