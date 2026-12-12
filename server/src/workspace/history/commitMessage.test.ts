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
    expect(await commitMessage(r.dir, false, ask)).toEqual({ message: 'Change a.txt' });
    expect(prompts[0]).toContain('+staged line');
    expect(prompts[0]).not.toContain('unstaged line');
    expect(prompts[0]).toContain('Add a.txt');
  });

  it('falls back to the unstaged diff', async () => {
    const r = repo();
    writeFileSync(path.join(r.dir, 'a.txt'), 'unstaged line\n');
    let prompt = '';
    await commitMessage(r.dir, false, async (p) => {
      prompt = p;
      return 'Edit a.txt';
    });
    expect(prompt).toContain('+unstaged line');
  });

  it('includes untracked files in the unstaged fallback', async () => {
    const r = repo();
    writeFileSync(path.join(r.dir, 'new file.txt'), 'brand new line\n');
    let prompt = '';
    await commitMessage(r.dir, false, async (p) => {
      prompt = p;
      return 'Add new file';
    });
    expect(prompt).toContain('new file.txt');
    expect(prompt).toContain('+brand new line');
    writeFileSync(path.join(r.dir, 'a.txt'), 'edited line\n');
    await commitMessage(r.dir, false, async (p) => {
      prompt = p;
      return 'Edit files';
    });
    expect(prompt).toContain('+edited line');
    expect(prompt).toContain('+brand new line');
  });

  it("describes HEAD's change plus the staged one when amending", async () => {
    const r = repo();
    writeFileSync(path.join(r.dir, 'b.txt'), 'head line\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'Add b.txt']);
    writeFileSync(path.join(r.dir, 'a.txt'), 'staged line\n');
    r.sh(['add', '.']);
    const prompts: string[] = [];
    const ask = async (p: string) => {
      prompts.push(p);
      return 'Edit files';
    };
    await commitMessage(r.dir, true, ask);
    await commitMessage(r.dir, false, ask);
    expect(prompts[0]).toContain('+head line');
    expect(prompts[0]).toContain('+staged line');
    expect(prompts[0]).not.toContain('Add b.txt');
    expect(prompts[1]).not.toContain('+head line');
    expect(prompts[1]).toContain('+staged line');
  });

  it('amends the root commit against the empty tree', async () => {
    const r = repo();
    let prompt = '';
    await commitMessage(r.dir, true, async (p) => {
      prompt = p;
      return 'Add a.txt';
    });
    expect(prompt).toContain('+one');
  });

  it('refuses an empty diff and an empty answer', async () => {
    const r = repo();
    await expect(commitMessage(r.dir, false, async () => 'x')).rejects.toThrow('Nothing to describe');
    writeFileSync(path.join(r.dir, 'a.txt'), 'two\n');
    await expect(commitMessage(r.dir, false, async () => '  \n')).rejects.toThrow('No message came back');
  });
});
