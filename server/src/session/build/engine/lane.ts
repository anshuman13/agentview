import { readFile } from 'node:fs/promises';
import { finalCheck } from '../../../../../shared/build/specTasks.js';
import { errText } from '../../../../../shared/util.js';
import { headOf, MAX_COMMITS } from '../commits.js';
import { specFile } from './brief.js';
import { runCheck } from './check.js';
import { branchOf, commitOf, inTheWay, makeMerge, makeRemoval, moveTo } from './merge.js';
import type { EngineBuild } from './runner.js';
import type { Sent } from './taskAgent.js';
import { treeOf } from './trees.js';
import type { EngineFeature } from './types.js';

export const CHECK_MS = 30 * 60_000;
// How often a merge is made again when the branch moved meanwhile.
const TRIES = 3;

const ASK_CHAT = 'Ask in the chat to take it out';

type Result = { ok: boolean; detail: string; yours?: boolean };
const yours = (detail: string): Result => ({ ok: false, yours: true, detail });

type Options = {
  build(): EngineBuild;
  // Throws once the runner is closed, so nothing is changed after it.
  save(patch: Partial<EngineBuild>): void;
  checkMs?: number;
};

// Merges one task at a time in the build's own folder, and runs the check command of a feature there. Each can run twice:
// git itself says what is merged already.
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
        const r = await (step === 'merge' ? this.merge(task) : this.check());
        return r && { kind, task, ...r };
      } catch (err) {
        return { kind, task, ...yours(errText(err)) };
      }
    });
  }

  // Takes the commits of a feature the search found out of the branch again, in one commit. It can run twice.
  takeOut(feature: string): Promise<void> {
    return this.queue(async () => {
      const f = this.b.build.features.find((x) => x.id === feature);
      if (f && !f.found?.out) await this.removeAll(f);
    });
  }

  // Ends a running check. Without a word more, for a host that ends.
  stop() {
    this.cut.abort();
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
    if (!tip) return { ok: true, detail: "It worked on the build's own branch" };
    return this.bringIn(task, tip);
  }

  private async bringIn(task: number, tip: string): Promise<Result> {
    const { cwd } = this.b;
    for (let n = 1; ; n++) {
      const before = await commitOf(cwd, 'HEAD');
      const { commit, files } = await makeMerge(cwd, task, before, tip);
      if (!commit)
        return {
          ok: false,
          detail: `it conflicts with the build's branch in ${files?.join(', ')}.\nIn your worktree, run \`git merge ${before}\`, solve the conflicts and commit.`,
        };
      if (commit === before) return { ok: true, detail: 'It was on the branch already' };
      if (this.cut.signal.aborted) return yours('The build stopped');
      const why = await this.moveIn(commit);
      if (!why) return { ok: true, detail: 'Merged' };
      if (n < TRIES && (await headOf(cwd)) !== before) continue;
      return yours(`${why}. Clear that up in ${cwd}, then answer here.`);
    }
  }

  private async removeAll({ name, tasks }: EngineFeature) {
    const { cwd, branch, build } = this.b;
    const head = await headOf(cwd);
    if (!head) throw new Error('This folder has no git history to take it out of');
    if (branch !== undefined && (await branchOf(cwd)) !== branch)
      throw new Error(`${cwd} is no longer on ${branch || 'the commit it was on'}. Switch it back first`);
    const own = build.tasks.filter((t) => tasks.includes(t.n)).map((t) => t.commits);
    // The list of a task stops there, so the rest of its work would stay.
    if (own.some((c) => c.length >= MAX_COMMITS)) throw new Error(`It has too many commits. ${ASK_CHAT}`);
    const { commit, files } = await makeRemoval(cwd, head, own.flat().reverse(), name);
    if (!commit) throw new Error(`Later work changed the same lines in ${files?.join(', ')}. ${ASK_CHAT}`);
    const why = commit === head ? null : await this.moveIn(commit);
    if (why) throw new Error(`Could not take it out: ${why}`);
  }

  // Returns why git would not move the checkout.
  private async moveIn(commit: string) {
    const { cwd } = this.b;
    try {
      await moveTo(cwd, commit);
    } catch (err) {
      return (await headOf(cwd)) === commit ? null : inTheWay(err);
    }
    return null;
  }

  private async check(): Promise<Result | null> {
    const { cwd, branch, build } = this.b;
    const { command } = build.check;
    const passed = { ok: true, detail: command ? `\`${command}\` passed` : 'No check command' };
    if (branch !== undefined && (await branchOf(cwd)) !== branch) return yours(this.moved());
    const head = await headOf(cwd);
    const { checked } = this.b;
    // The feature before it left the same commit.
    if (!command || (checked?.command === command && checked.head === head)) return passed;
    const ran = await runCheck(command, cwd, this.o.checkMs ?? CHECK_MS, this.cut.signal);
    if (!ran) return null;
    if (!ran.ok) return { ok: false, detail: `\`${command}\` ${ran.why}\n${ran.out}`.trim() };
    if (head) this.o.save({ checked: { head, command } });
    return passed;
  }

  private moved() {
    return `${this.b.cwd} is no longer on ${this.b.branch || 'the commit it was on'}. Switch it back, then answer here.`;
  }
}
