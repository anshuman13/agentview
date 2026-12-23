import path from 'node:path';
import { BUILD_CAP_PCT } from '../../../../../shared/build/build.js';
import {
  DESIGN_THEMES,
  builtFile,
  designDir,
  sentBackTask,
  type ComparedScreen,
  type DesignScreen,
  type DesignState,
} from '../../../../../shared/build/design.js';
import { compareBrief, parseCompare, type CompareScreen } from './designBriefs.js';
import type { FoundScreen } from './recap.js';
import { specScreens } from '../../../../../shared/build/specTasks.js';
import { onDisk } from '../../../workspace/mekk.js';
import type { ChatRun } from '../../../../../shared/protocol.js';
import { plural } from '../../../../../shared/util.js';
import type { AgentSession } from '../../session.js';
import type { DesignStep } from './design.js';
import {
  clearCompare,
  compareKind,
  needsAnswer,
  readCompare,
  takeBuilt,
  type SavedCompare,
  type SavedDesign,
} from '../design/designFiles.js';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// The end of a build with a design: the built screens beside their designs, your answers, and what goes back. BuildLoop
// runs the turn. Everything is kept in the design's state.json. A build without a design has nothing to compare.
export class CompareStep {
  constructor(
    private s: AgentSession,
    private design: DesignStep,
  ) {}

  private open(run: ChatRun): { slug: string; state: SavedDesign; compare: SavedCompare } | null {
    if (!run.design) return null;
    const state = this.design.state(run);
    // A second build of the same spec looks at its own result.
    if (state.compare?.run !== run.id) state.compare = { run: run.id, asked: [], results: {}, accepted: [], back: {} };
    return { slug: run.design.slug, state, compare: state.compare };
  }

  private kind(run: ChatRun, state: SavedDesign, screen: DesignScreen) {
    return compareKind(state, run.design?.path ?? null, screen);
  }

  // The names the final check uses for the screens it finds. Undefined for a build that compares nothing.
  names(run: ChatRun) {
    return run.design && this.design.state(run).list.screens.map((s) => s.name);
  }

  // What the final check says the diff adds or lays out anew. One that counted as small has a design to miss after all.
  found(run: ChatRun, screens: FoundScreen[], markdown: string) {
    const at = this.open(run);
    if (!at || !screens.length) return;
    const { state } = at;
    for (const { name, change } of screens) {
      const listed = state.list.screens.find((s) => same(s.name, name));
      if (listed && listed.change === 'small' && !state.skipped?.includes(listed.id)) listed.change = change;
      // You approved a spec that names it after you chose to go on without a design.
      const known = listed || (state.skip && specScreens(markdown).some((s) => same(s.name, name)));
      if (!known) this.design.addScreen(state, name, 'the build changed it', change);
    }
    this.design.changed(run);
  }

  // Takes in the screens the spec names and the list does not.
  addNamed(run: ChatRun, markdown: string) {
    const at = this.open(run);
    if (!at || at.state.skip) return;
    const { state } = at;
    const missing = specScreens(markdown).filter((n) => !state.list.screens.some((s) => same(s.name, n.name)));
    for (const { name, small } of missing)
      if (!state.list.screens.some((s) => same(s.name, name)))
        this.design.addScreen(state, name, 'the spec names it', small ? 'small' : 'new');
    if (missing.length) this.design.changed(run);
  }

  // The screens without a design that exist, for a picture from before the build, and where it goes.
  before(run: ChatRun) {
    const at = this.open(run);
    if (!at) return undefined;
    const screens = at.state.list.screens.filter(
      (s) => s.change !== 'new' && this.kind(run, at.state, s) === 'picture',
    );
    return { dir: onDisk(path.join(this.s.cwd, designDir(at.slug))), screens };
  }

  // The screens that still have to be compared, those that went back included.
  due(run: ChatRun, markdown: string): DesignScreen[] {
    this.addNamed(run, markdown);
    const at = this.open(run);
    if (!at) return [];
    at.compare.asked = at.state.list.screens
      .filter((s) => !at.compare.results[s.id] && this.kind(run, at.state, s))
      .map((s) => s.id);
    return at.state.list.screens.filter((s) => at.compare.asked.includes(s.id));
  }

  private states(state: SavedDesign, id: string): DesignState[] {
    const drawn = state.versions.find((v) => v.screen === id && v.version === state.approved[id])?.states;
    return drawn?.length ? drawn : ['filled'];
  }

  // The brief of a fresh turn. What an earlier one left of these screens is removed first.
  brief(run: ChatRun, markdown: string) {
    const due = this.due(run, markdown);
    const at = this.open(run);
    if (!at) return '';
    const ids = due.map((s) => s.id);
    clearCompare(this.s.cwd, at.slug, ids);
    this.design.changed(run);
    const screens = due.map((screen): CompareScreen => {
      const version = at.state.approved[screen.id];
      return { screen, states: this.states(at.state, screen.id), ...(version && { version }) };
    });
    return compareBrief(at.slug, screens);
  }

  // Takes in the result of the turn. Returns what is wrong with it, or null when every screen has one.
  read(run: ChatRun): string | null {
    const at = this.open(run);
    if (!at) return null;
    const { slug, state, compare } = at;
    const text = readCompare(this.s.cwd, slug);
    const got = text === null ? { problem: 'there is no compare.json' } : parseCompare(text);
    if ('problem' in got) return got.problem;
    for (const result of got.comparison.screens)
      if (compare.asked.includes(result.id))
        compare.results[result.id] = this.checked(slug, result, this.states(state, result.id));
    compare.asked = compare.asked.filter((id) => !compare.results[id]);
    this.design.changed(run);
    return compare.asked.length ? `compare.json has no entry for ${compare.asked.join(', ')}` : null;
  }

  // Only pictures that are there count, and one that is missing always has a reason.
  private checked(slug: string, result: ComparedScreen, states: DesignState[]): ComparedScreen {
    const { id } = result;
    const shots = states.flatMap((state) => DESIGN_THEMES.map((theme) => ({ state, theme })));
    const pictures = shots.flatMap(({ state, theme }) => {
      const file = builtFile(id, state, theme);
      const named = result.pictures.find((p) => p.state === state && p.theme === theme);
      return named && takeBuilt(this.s.cwd, slug, named.file, file) ? [{ state, theme, file }] : [];
    });
    const missing = shots.filter((s) => !pictures.some((p) => p.state === s.state && p.theme === s.theme));
    const reason = `No picture of ${missing.map((m) => `${m.state} in ${m.theme}`).join(', ')}, and no reason was given`;
    const problem = missing.length ? (result.problem ?? reason) : undefined;
    return {
      id,
      pictures,
      differences: result.differences,
      ...(problem && { problem }),
    };
  }

  // The screens without a result get the reason in place of their pictures, so you can still answer.
  giveUp(run: ChatRun, problem: string) {
    const at = this.open(run);
    if (!at?.compare.asked.length) return;
    for (const id of at.compare.asked) at.compare.results[id] = { id, pictures: [], differences: [], problem };
    at.compare.asked = [];
    this.design.changed(run);
  }

  // Whether a built screen waits for your answer. An unattended build waits for nobody.
  waits(run: ChatRun) {
    const at = run.auto ? null : this.open(run);
    return Boolean(at?.state.list.screens.some((s) => needsAnswer(at.state, run.design?.path ?? null, s)));
  }

  private compared(run: ChatRun, screen: string) {
    const at = this.open(run);
    const result = at?.compare.results[screen];
    if (!at || !result) throw new Error('This screen was not compared');
    return { compare: at.compare, result };
  }

  accept(run: ChatRun, screen: string) {
    const { compare } = this.compared(run, screen);
    delete compare.back[screen];
    if (!compare.accepted.includes(screen)) compare.accepted.push(screen);
    this.design.changed(run);
  }

  acceptAll(run: ChatRun) {
    const at = this.open(run);
    for (const s of at?.state.list.screens ?? [])
      if (at && needsAnswer(at.state, run.design?.path ?? null, s)) this.accept(run, s.id);
  }

  sendBack(run: ChatRun, screen: string, text: string) {
    const { compare, result } = this.compared(run, screen);
    if (!text.trim() && !result.differences.length) throw new Error('Say what to change on this screen');
    if ((this.s.state.session.usage?.week?.pct ?? 0) >= BUILD_CAP_PCT)
      throw new Error('The weekly usage limit is close, so nothing more is built');
    compare.accepted = compare.accepted.filter((id) => id !== screen);
    compare.back[screen] = text.trim();
    this.design.changed(run);
  }

  // An unattended build sends the differences back once. True when there are any.
  sendOnce(run: ChatRun) {
    const at = this.open(run);
    if (!at || at.compare.sent) return false;
    for (const { id, differences } of Object.values(at.compare.results))
      if (differences.length) at.compare.back[id] = '';
    at.compare.sent = true;
    this.design.changed(run);
    return Object.keys(at.compare.back).length > 0;
  }

  // One task for each screen that goes back.
  tasks(run: ChatRun, markdown: string) {
    const at = this.open(run);
    if (!at) return [];
    const { slug, state, compare } = at;
    return state.list.screens
      .filter((s) => s.id in compare.back)
      .map((screen) => {
        const { differences = [] } = compare.results[screen.id] ?? {};
        const version = state.approved[screen.id];
        return sentBackTask(markdown, {
          slug,
          screen,
          version,
          differences,
          note: compare.back[screen.id],
        });
      });
  }

  // Their tasks are in the spec: these screens are compared again after them.
  started(run: ChatRun) {
    const at = this.open(run);
    if (!at) return;
    for (const id of Object.keys(at.compare.back)) delete at.compare.results[id];
    at.compare.back = {};
    this.design.changed(run);
  }

  // For the recap: what nobody accepted.
  left(run: ChatRun) {
    const at = this.open(run);
    if (!at) return [];
    const { state, compare } = at;
    return state.list.screens.flatMap((s) => {
      const result = compare.results[s.id];
      if (!result || compare.accepted.includes(s.id)) return [];
      const n = result.differences.length;
      const found = [
        this.kind(run, state, s) === 'undesigned' ? 'not designed' : '',
        n ? `${plural(n, 'difference')}: ${result.differences.map((d) => d.text).join('; ')}` : '',
        result.problem ?? '',
      ].filter(Boolean);
      return found.length ? [`${s.name}: ${found.join('. ')}`] : [];
    });
  }
}
