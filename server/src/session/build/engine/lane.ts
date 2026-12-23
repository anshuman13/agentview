import { readFile } from 'node:fs/promises';
import { STEP_FROM } from '../../../../../shared/build/build.js';
import { finalCheck } from '../../../../../shared/build/specTasks.js';
import { errText } from '../../../../../shared/util.js';
import { log } from '../../../log.js';
import { headOf, uncommitted } from '../commits.js';
import { specFile } from './brief.js';
import { runCheck } from './check.js';
import { branchOf, commitOf, contains, inTheWay, makeMerge, moveTo, Rewritten, takeOut, type Merged } from './merge.js';
import type { EngineBuild } from './runner.js';
import type { Sent } from './taskAgent.js';
import { treeOf } from './trees.js';

export const CHECK_MS = 30 * 60_000;
// How often a merge is made again when the branch moved meanwhile.
const TRIES = 3;

type Result = { ok: boolean; detail: string; yours?: boolean };
const yours = (detail: string): Result => ({ ok: false, yours: true, detail });

type Options = {
  build(): EngineBuild;
  // Throws once the runner is closed, so nothing is changed after it.
  save(patch: Partial<EngineBuild>): void;
  checkMs?: number;
};

// Merges and checks one task at a time in the build's own folder. Each step can run twice: what is on the branch without a
// passed check is saved before it gets there.
export class LaneWork {
  private cut = new AbortController();
  private last: Promise<unknown> = Promise.resolve();

  constructor(private o: Options) {}

  private get b() {
    return this.o.build();
  }

  // Null when the build stopped or closed meanwhile.
  run(step: 'merge' | 'check', task: number): Promise<Sent | null> {
    return this.queue(async () => {
      if (this.cut.signal.aborted) return null;
      const kind = step === 'merge' ? 'merge_result' : 'check_result';
      try {
        const changed = await this.changedCheck();
        if (changed) return { kind: 'check_changed', task, ...changed };
        const r = await (step === 'merge' ? this.merge(task) : this.check(task));
        return r && { kind, task, ...r };
      } catch (err) {
        return { kind, task, ...yours(errText(err)) };
      }
    });
  }

  // Ends a running check. Without a word more, for a host that ends.
  stop() {
    this.cut.abort();
  }

  // For a build that has stopped: what was merged and not checked goes out again. Returns why it could not.
  clean(): Promise<string | null> {
    this.stop();
    return this.queue(() => this.leftOver());
  }

  private queue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.last.then(work);
    this.last = next.catch(() => undefined);
    return next;
  }

  private async changedCheck() {
    const line = finalCheck(await readFile(specFile(this.b), 'utf8')).command;
    return line === this.b.build.check.line ? null : { line };
  }

  private async merge(task: number): Promise<Result> {
    const { cwd, branch } = this.b;
    const tree = treeOf(this.b, task);
    if (branch !== undefined && (await branchOf(cwd)) !== branch) return yours(this.moved());
    const tip = tree && (await commitOf(tree.dir, 'HEAD').catch(() => commitOf(cwd, `refs/heads/${tree.branch}`)));
    const { merged } = this.b;
    // It ran before a restart.
    const mine = merged?.task === task && tip && (await contains(cwd, 'HEAD', merged.after));
    if (mine && (await contains(cwd, merged.after, tip))) return { ok: true, detail: 'It is on the branch' };
    const left = await this.leftOver();
    if (left) return yours(`the last merge is still on the branch: ${left}`);
    if (!tip) return { ok: true, detail: "It worked on the build's own branch" };
    return this.bringIn(task, tip);
  }

  private async bringIn(task: number, tip: string): Promise<Result> {
    const { cwd } = this.b;
    for (let n = 1; ; n++) {
      const before = await commitOf(cwd, 'HEAD');
      const { commit, files, onto } = await makeMerge(cwd, task, before, tip, treeOf(this.b, task)?.undone);
      if (!commit)
        return {
          ok: false,
          detail: `it conflicts with the build's branch in ${files?.join(', ')}.\nIn your worktree, run \`git merge ${onto}\`, solve the conflicts and commit.`,
        };
      if (commit === before) return { ok: true, detail: 'It was on the branch already' };
      if (this.cut.signal.aborted) return yours('The build stopped');
      const why = await this.moveIn({ task, before, after: commit });
      if (!why) return { ok: true, detail: 'Merged' };
      if (n < TRIES && (await headOf(cwd)) !== before) continue;
      return yours(`${why}. Clear that up in ${cwd}, then answer here.`);
    }
  }

  // Saved first, so a restart knows what is on the branch. Returns why git would not move the checkout.
  private async moveIn(merged: Merged) {
    const { cwd } = this.b;
    this.o.save({ merged });
    try {
      await moveTo(cwd, merged.after);
    } catch (err) {
      if ((await headOf(cwd)) === merged.after) return null;
      this.o.save({ merged: undefined });
      return inTheWay(err);
    }
    return null;
  }

  private async check(task: number): Promise<Result | null> {
    const { cwd, branch, merged, build } = this.b;
    const mine = merged?.task === task ? merged : undefined;
    const { command } = build.check;
    const head = await headOf(cwd);
    const { checked } = this.b;
    const passed = { ok: true, detail: command ? `\`${command}\` passed` : 'No check command' };
    if (mine?.passed) return passed;
    if (branch !== undefined && (await branchOf(cwd)) !== branch) return yours(await this.out(this.moved()));
    // The check after the last merge saw the same commit.
    if (task > STEP_FROM && command && checked?.command === command && checked.head === head) return passed;
    const ran = command && (await runCheck(command, cwd, this.o.checkMs ?? CHECK_MS, this.cut.signal));
    if (ran === null) return null;
    if (!ran || ran.ok) {
      this.o.save({
        ...(mine && { merged: { ...mine, passed: true } }),
        ...(command && head && { checked: { head, command } }),
      });
      return passed;
    }
    const failed = `\`${command}\` ${ran.why}`;
    const left = await this.leftOver();
    if (left) return yours(`${failed}, and its commits are still on the build's branch: ${left}`);
    return { ok: false, detail: await this.toAgent(failed, ran.out, mine?.before) };
  }

  // What the agent gets about a failed check. before: the commit its merge was taken back to.
  private async toAgent(failed: string, out: string, before?: string) {
    const { cwd } = this.b;
    const dirty = await uncommitted(cwd);
    const lines = [failed];
    if (out) lines.push('The end of its output:', out);
    lines.push(`It ran in ${cwd}.`);
    if (dirty.length)
      lines.push(`That folder also has uncommitted changes of the user, in ${dirty.join(', ')}. Leave them alone.`);
    if (before)
      lines.push(
        `Your commits are off the build's branch again. To work on what the other tasks merged, run \`git merge ${before}\` in your worktree first.`,
      );
    return lines.join('\n');
  }

  private moved() {
    return `${this.b.cwd} is no longer on ${this.b.branch || 'the commit it was on'}. Switch it back, then answer here.`;
  }

  private async out(why: string) {
    const left = await this.leftOver();
    return left ? `${why} Its commits are still on the build's branch: ${left}` : why;
  }

  // Takes a merge without a passed check out of the branch. Returns why it could not.
  private async leftOver() {
    const { cwd, branch, merged, trees } = this.b;
    if (!merged || merged.passed) return null;
    try {
      const { undone } = await takeOut(cwd, branch, merged);
      const tree = trees?.[merged.task];
      this.o.save({
        merged: undefined,
        ...(undone && tree && { trees: { ...trees, [merged.task]: { ...tree, undone } } }),
      });
      return null;
    } catch (err) {
      log('build', `could not take task ${merged.task} out of the branch`, err);
      // It is there under other names, which only you can sort out.
      if (err instanceof Rewritten) this.o.save({ merged: undefined });
      return inTheWay(err);
    }
  }
}
