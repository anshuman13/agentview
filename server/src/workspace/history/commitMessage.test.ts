import { mkdirSync, writeFileSync } from 'node:fs';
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

  it('refuses an empty diff and an empty answer', async () => {
    const r = repo();
    await expect(commitMessage(r.dir, false, async () => 'x')).rejects.toThrow('Nothing to describe');
    writeFileSync(path.join(r.dir, 'a.txt'), 'two\n');
    await expect(commitMessage(r.dir, false, async () => '  \n')).rejects.toThrow('No message came back');
  });
});

describe('commitMessage in a subfolder', () => {
  function subRepo() {
    const r = tempRepo();
    const sub = path.join(r.dir, 'sub');
    mkdirSync(sub);
    const write = (file: string, text: string) => writeFileSync(path.join(r.dir, file), text);
    for (const file of ['a.ts', 'c.ts', 'sub/b.ts', 'sub/d.ts']) write(file, 'one\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'Add files']);
    const prompt = async () => {
      let sent = '';
      await commitMessage(sub, false, async (p) => {
        sent = p;
        return 'Edit files';
      });
      return sent;
    };
    return { ...r, write, prompt };
  }

  it('leaves out unstaged and untracked files outside the folder with nothing staged', async () => {
    const r = subRepo();
    r.write('a.ts', 'root change\n');
    r.write('new.ts', 'root untracked\n');
    r.write('sub/b.ts', 'sub change\n');
    r.write('sub/new.ts', 'sub untracked\n');
    const sent = await r.prompt();
    expect(sent).toContain('+sub change');
    expect(sent).toContain('+sub untracked');
    expect(sent).not.toContain('root change');
    expect(sent).not.toContain('root untracked');
  });

  it("adds the folder's changes to what is staged outside it", async () => {
    const r = subRepo();
    r.write('a.ts', 'root staged\n');
    r.sh(['add', 'a.ts']);
    r.write('c.ts', 'root unstaged\n');
    r.write('sub/b.ts', 'sub change\n');
    r.write('sub/new.ts', 'sub untracked\n');
    const sent = await r.prompt();
    expect(sent).toContain('+root staged');
    expect(sent).toContain('+sub change');
    expect(sent).toContain('+sub untracked');
    expect(sent).not.toContain('root unstaged');
  });

  it('sends only what is staged, also outside, with a file in the folder staged', async () => {
    const r = subRepo();
    r.write('a.ts', 'root staged\n');
    r.write('sub/b.ts', 'sub staged\n');
    r.sh(['add', '.']);
    r.write('sub/d.ts', 'sub unstaged\n');
    r.write('sub/new.ts', 'sub untracked\n');
    const sent = await r.prompt();
    expect(sent).toContain('+root staged');
    expect(sent).toContain('+sub staged');
    expect(sent).not.toContain('sub unstaged');
    expect(sent).not.toContain('sub untracked');
  });

  it('counts a file moved out of the folder as staged outside', async () => {
    const r = subRepo();
    r.write('sub/d.ts', 'a file of its own\n');
    r.sh(['commit', '-qam', 'Edit d.ts']);
    r.sh(['mv', 'sub/d.ts', 'd.ts']);
    r.write('sub/b.ts', 'sub change\n');
    const sent = await r.prompt();
    expect(sent).toContain('rename to d.ts');
    expect(sent).toContain('+sub change');
  });
});
