import { CHECK_YOURSELF, designPath, drawBrief, parseScreens, screensSlug } from './designBriefs.js';
import {
  designDir,
  designMeta,
  type DesignPath,
  type DesignScreen,
  type ScreenList,
} from '../../../../../shared/build/design.js';
import { buildSpecPrompt, buildStartPrompt, designedSpecPrompt } from './briefs.js';
import { specDesign, specScreens } from '../../../../../shared/build/specTasks.js';
import type { ChatRun, DesignAct } from '../../../../../shared/protocol.js';
import { plural } from '../../../../../shared/util.js';
import { log } from '../../../log.js';
import type { AgentSession } from '../../session.js';
import {
  changedVersion,
  copyReference,
  dropVersion,
  keepVersion,
  newLists,
  problemOf,
  readState,
  readVersion,
  restoreVersion,
  versionFiles,
  writeState,
  type SavedDesign,
} from '../design/designFiles.js';

// The design step of a build: the list of screens, the versions of each, your notes and approvals. BuildLoop runs the
// turns and asks here what the next one is. Files are read at once, without a wait: a message queued behind a turn
// goes out right after it and needs the versions that turn drew.

// The rounds a build without approval draws: a version, and one more after its own check.
const AUTO_ROUNDS = 2;

type Act<Op extends DesignAct['op']> = Extract<DesignAct, { op: Op }>;

const slugOf = (text: string, or: string) =>
  text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 40)
    .trim()
    .replace(/ /g, '-') || or;

const isPhone = (text: string) => /\b(phone|android|mobile)\b/i.test(text);

// Why the rules picked a path: "3 new screens, 1 new layout".
function reasonOf(screens: DesignScreen[]) {
  const count = (change: DesignScreen['change']) => screens.filter((s) => s.change === change).length;
  const parts = [
    count('new') && plural(count('new'), 'new screen'),
    count('layout') && plural(count('layout'), 'new layout'),
  ].filter(Boolean);
  if (parts.length) return parts.join(', ');
  return screens.length ? 'Only small changes' : 'No screen changes';
}

const bigOnes = (screens: DesignScreen[]) => screens.filter((s) => s.change !== 'small').map((s) => s.id);

export class DesignStep {
  // Your message has taken the turn that was about to go out.
  private taken = false;
  private saved: { slug: string; state: SavedDesign } | null = null;

  constructor(private s: AgentSession) {}

  // The state of the run's design, which Compare keeps its results in. One that cannot be read is made again from the list and the versions in the folder.
  state(run: ChatRun): SavedDesign {
    const slug = run.design?.slug ?? '';
    if (this.saved?.slug !== slug) {
      const state = readState(this.s.cwd, slug) ?? this.fresh(run, slug, this.listOf(slug));
      this.saved = { slug, state };
    }
    return this.saved.state;
  }

  private listOf(slug: string) {
    const text = newLists(this.s.cwd, 0).find((l) => l.slug === slug)?.text;
    const parsed = text ? parseScreens(text) : null;
    return parsed && 'list' in parsed ? parsed.list : null;
  }

  private save(run: ChatRun, slug: string, path: DesignPath | null) {
    try {
      if (this.saved) writeState(this.s.cwd, slug, this.saved.state);
    } catch (err) {
      // Kept in memory, so the build goes on until a restart.
      log('build', 'design state', err);
    }
    this.s.runs.update(run.id, { design: { slug, path, at: Date.now() } });
  }

  changed(run: ChatRun) {
    if (run.design) this.save(run, run.design.slug, run.design.path);
  }

  private fresh(run: ChatRun, slug: string, list: ScreenList | null): SavedDesign {
    const state: SavedDesign = {
      run: run.id,
      list: list ?? { title: run.title.replace(/^Build: /, ''), screens: [] },
      listed: Boolean(list),
      reason: list ? reasonOf(list.screens) : 'The list of screens could not be read',
      draw: bigOnes(list?.screens ?? []),
      versions: [],
      before: {},
      approved: {},
      unseen: [],
      notes: [],
      rounds: 0,
      pictures: {},
    };
    this.readVersions(slug, state);
    for (const v of state.versions) state.before[v.screen] = v.version;
    return state;
  }

  // Takes in the versions the folder has and the state does not. Returns the new ones.
  private readVersions(slug: string, state: SavedDesign) {
    const { cwd } = this.s;
    const added = versionFiles(cwd, slug)
      .filter((f) => state.list.screens.some((s) => s.id === f.id))
      .filter((f) => !state.versions.some((v) => v.screen === f.id && v.version === f.version))
      .flatMap(({ id: screen, version }) => {
        const got = readVersion(cwd, slug, screen, version);
        if ('data' in got) {
          this.keep(slug, screen, version, got.data);
          return [{ screen, version, at: got.at, ...designMeta(got.data.toString('utf8')) }];
        }
        // A folder or a link with that name is no version.
        if (got.problem === 'gone') return [];
        return [{ screen, version, at: Date.now(), summary: '', states: [], problem: problemOf(got.problem) }];
      });
    state.versions = [...state.versions, ...added].sort((a, b) => a.version - b.version);
    return added;
  }

  private keep(slug: string, screen: string, version: number, data: Buffer) {
    try {
      keepVersion(this.s.cwd, slug, screen, version, data);
    } catch (err) {
      log('build', 'design version', err);
    }
  }

  // The list this chat wrote since the run started.
  private readList(run: ChatRun): { slug: string; list: ScreenList } | { problem: string; slug?: string } {
    const found = newLists(this.s.cwd, run.startedAt);
    const written = this.s.state.events.flatMap((e) =>
      e.kind === 'tool_use' && e.at >= run.startedAt ? (screensSlug(String(e.input.file_path ?? '')) ?? []) : [],
    );
    // Another build in this project may write one at the same time.
    const own = found.find((l) => written.includes(l.slug)) ?? found[0];
    if (!own) return { problem: 'there is no screens.json' };
    const parsed = parseScreens(own.text);
    return 'list' in parsed ? { slug: own.slug, list: parsed.list } : { problem: parsed.problem, slug: own.slug };
  }

  // After the first turn: the path of the build, or the list again when it cannot be used.
  // again: a list that cannot be used is asked for once more.
  decide(run: ChatRun, again: boolean): { path: DesignPath | null } | { ask: string } {
    const got = this.readList(run);
    if ('problem' in got && again) return { ask: got.problem };
    const list = 'list' in got ? got.list : null;
    const slug = got.slug ?? slugOf(run.what, 'build');
    const path = list && designPath(list.screens);
    this.saved = { slug, state: this.fresh(run, slug, list) };
    this.copyPictures(slug);
    this.save(run, slug, path);
    return { path };
  }

  // While the card waits you may have asked for another list.
  reread(run: ChatRun) {
    const got = this.readList(run);
    const old = this.state(run);
    if (!('list' in got) || JSON.stringify(got.list) === JSON.stringify(old.list)) return;
    // Those a spec named without a design are not in the agent's list.
    const names = got.list.screens.map((s) => s.name.toLowerCase());
    const kept = run.spec
      ? old.list.screens.filter((s) => old.draw.includes(s.id) && !names.includes(s.name.toLowerCase()))
      : [];
    const list = { ...got.list, screens: [...got.list.screens, ...kept] };
    const state = this.fresh(run, got.slug, list);
    const has = (id: string) => list.screens.some((s) => s.id === id);
    state.approved = Object.fromEntries(Object.entries(old.approved).filter(([id]) => has(id)));
    if (run.design?.slug === got.slug) state.before = old.before;
    this.saved = { slug: got.slug, state };
    this.copyPictures(got.slug);
    this.save(run, got.slug, designPath(list.screens));
  }

  private copyPictures(slug: string) {
    if (!this.saved) return;
    const { list, pictures } = this.saved.state;
    for (const { id, reference } of list.screens) {
      const name = reference && copyReference(this.s.cwd, slug, id, reference.image);
      if (name) pictures[id] = name;
    }
  }

  // An existing spec whose "Design:" line names a design with approved versions.
  fromSpec(run: ChatRun, markdown: string) {
    const slug = specDesign(markdown);
    const state = slug ? readState(this.s.cwd, slug) : null;
    if (!slug || !state || !Object.keys(state.approved).length) return;
    this.saved = { slug, state };
    this.s.runs.update(run.id, { design: { slug, path: 'design', at: Date.now() } });
  }

  // Goes to the design step. True when there is something to draw, false when versions wait for you already.
  begin(run: ChatRun) {
    const state = this.state(run);
    // You want a design where the rules saw no need: every listed screen gets one, or the request itself does.
    if (!state.draw.length && !state.list.screens.length) this.addScreen(state, state.list.title, run.what);
    if (!state.draw.length) state.draw = state.list.screens.map((s) => s.id);
    delete state.skip;
    delete state.skipped;
    delete state.specFrom;
    state.rounds = 0;
    const missing = this.waiting(state).filter((id) => !this.own(state, id));
    if (missing.length && !state.turn) state.turn = { drawings: missing.map((id) => this.drawing(state, id)) };
    const first = this.waiting(state)[0] ?? state.draw[0];
    const { version } = this.newest(state, first) ?? {};
    if (version) state.shown = { screen: first, version };
    if (run.design) this.save(run, run.design.slug, 'design');
    return Boolean(state.turn);
  }

  // You chose to go on without a design, or without the rest of it.
  leave(run: ChatRun, path: DesignPath) {
    const state = this.state(run);
    state.skip = true;
    state.skipped = state.list.screens.map((s) => s.id).filter((id) => !state.approved[id]);
    this.dropTurn(run, state);
    if (run.design) this.save(run, run.design.slug, path);
  }

  addScreen(state: SavedDesign, name: string, why: string, change: DesignScreen['change'] = 'new') {
    const ids = state.list.screens.map((s) => s.id);
    const base = slugOf(name, 'screen');
    let id = base;
    for (let n = 2; ids.includes(id); n++) id = `${base}-${n}`;
    const apps = new Set(state.list.screens.map((s) => s.app));
    const app = isPhone(`${name} ${why}`) || (apps.size === 1 && apps.has('phone')) ? 'phone' : 'desktop';
    // A comma would split the name in the spec's "Screens:" line.
    const screen: DesignScreen = { id, name: name.replace(/[,\s]+/g, ' ').trim(), app, change, why };
    state.list.screens.push(screen);
    return id;
  }

  // The screens the spec changes without an approved design. They join the design, so the card can offer it.
  undesigned(run: ChatRun, markdown: string) {
    const state = this.state(run);
    if (state.skip || (run.auto && state.guarded)) return false;
    const names = new Map<string, string>();
    for (const { name, small } of specScreens(markdown)) {
      const listed = state.list.screens.find((s) => s.name.toLowerCase() === name.toLowerCase());
      const fine = listed ? state.approved[listed.id] || listed.change === 'small' : small;
      if (!fine) names.set(listed?.id ?? this.addScreen(state, name, 'the spec adds it'), listed?.name ?? name);
    }
    if (!names.size) return false;
    state.draw = [...new Set([...state.draw, ...names.keys()])];
    state.reason = `The spec changes ${[...names.values()].join(', ')} without an approved design`;
    state.guarded = true;
    if (run.design) this.save(run, run.design.slug, 'design');
    return true;
  }

  private newest(state: SavedDesign, screen: string) {
    return state.versions.filter((v) => v.screen === screen).at(-1);
  }

  private usable(state: SavedDesign, screen: string) {
    return state.versions.filter((v) => v.screen === screen && !v.problem).at(-1);
  }

  // The newest version drawn for this run.
  private own(state: SavedDesign, screen: string) {
    const best = this.usable(state, screen);
    return best && best.version > (state.before[screen] ?? 0) ? best : undefined;
  }

  private drawing(state: SavedDesign, screen: string, from = this.usable(state, screen)?.version) {
    return { screen, version: (this.newest(state, screen)?.version ?? 0) + 1, ...(from && { from }) };
  }

  // The screens that still need your approval.
  private waiting(state: SavedDesign) {
    return state.draw.filter((id) => !state.approved[id]);
  }

  isDone(run: ChatRun) {
    const state = this.state(run);
    return state.draw.length > 0 && !this.waiting(state).length;
  }

  isDrawing(run: ChatRun) {
    return Boolean(this.state(run).turn);
  }

  // The brief of the open turn.
  brief(run: ChatRun) {
    const state = this.state(run);
    const { list, turn } = state;
    this.taken = false;
    if (turn?.touched) {
      // It starts over.
      delete turn.touched;
      this.changed(run);
    }
    const named = <T extends { screen: string }>(of: T[] = []) =>
      of.flatMap((d) => {
        const screen = list.screens.find((s) => s.id === d.screen);
        return screen ? [{ ...d, screen }] : [];
      });
    const changes = named(turn?.changes).map((c) => ({ ...c, next: this.drawing(state, c.screen.id).version }));
    const drawings = named(turn?.drawings);
    return drawBrief({ slug: run.design?.slug ?? '', request: run.what, drawings, changes, ask: turn?.ask });
  }

  get isTaken() {
    return this.taken;
  }

  // Your message in the design step is about the version on show, with the notes pinned on it. Whether it asks for a
  // change is for the agent to read, so nothing counts as drawn yet. One that follows a turn that was cut off goes with
  // what that turn was asked.
  message(run: ChatRun, text: string) {
    const state = this.state(run);
    const shown = state.shown ?? { screen: state.draw[0], version: 0 };
    const pinned = (n: SavedDesign['notes'][number]) => n.screen === shown.screen && n.version === shown.version;
    const own = state.notes.filter(pinned).flatMap((n) => n.notes);
    state.notes = state.notes.filter((n) => !pinned(n));
    const { drawings = [], changes = [], ask } = state.turn ?? {};
    const isShown = (v: { screen: string; version: number }) =>
      v.screen === shown.screen && v.version === shown.version;
    const fine = state.versions.some((v) => isShown(v) && !v.problem);
    const drawn = drawings.some((d) => d.screen === shown.screen);
    state.turn = {
      // Without a version that can be changed it asks for one.
      drawings: fine || drawn ? drawings : [this.drawing(state, shown.screen), ...drawings],
      changes: [...(fine && !drawn ? [shown] : []), ...changes.filter((c) => c.screen !== shown.screen)],
      ask: { text: [ask?.text, text].filter(Boolean).join('\n'), notes: [...(ask?.notes ?? []), ...own] },
    };
    this.changed(run);
    const brief = this.brief(run);
    this.taken = true;
    return brief;
  }

  // After a tool ran in a turn that answers you: the screens it started to write count as drawn from then on.
  touched(run: ChatRun) {
    const slug = run.design?.slug;
    const state = this.state(run);
    if (!slug || !state.turn?.changes?.length) return;
    const { turn } = state;
    const known = (of: { screen: string; version: number }[], id: string, version: number) =>
      of.some((v) => v.screen === id && v.version === version);
    const touched = versionFiles(this.s.cwd, slug)
      .filter(({ id }) => state.list.screens.some((s) => s.id === id))
      .filter(({ id, version }) =>
        known(state.versions, id, version)
          ? changedVersion(this.s.cwd, slug, id, version)
          : !known(turn.drawings, id, version),
      )
      .map(({ id, version }) => ({ screen: id, version }));
    if (JSON.stringify(touched) === JSON.stringify(turn.touched ?? [])) return;
    turn.touched = touched;
    this.changed(run);
  }

  // The screens the running turn draws, which cannot be approved until it ends.
  private busy(run: ChatRun, turns: boolean) {
    if (!turns) return [];
    this.touched(run);
    const { drawings = [], touched = [] } = this.state(run).turn ?? {};
    return [...drawings, ...touched].map((d) => d.screen);
  }

  // Takes in the versions your message changed in place.
  private takeChanges(slug: string, state: SavedDesign) {
    if (!state.turn?.changes?.length) return [];
    return state.versions.filter((v) => {
      const got = changedVersion(this.s.cwd, slug, v.screen, v.version);
      if (!got || 'problem' in got) return false;
      this.keep(slug, v.screen, v.version, got.data);
      Object.assign(v, { at: got.at, ...designMeta(got.data.toString('utf8')) });
      return true;
    });
  }

  // After a turn that ended well: its versions are kept, and an approved screen that got a new or changed one waits again.
  drawn(run: ChatRun) {
    const state = this.state(run);
    const slug = run.design?.slug ?? '';
    const drew = [...this.takeChanges(slug, state), ...this.readVersions(slug, state)];
    for (const { screen } of drew) {
      if (state.approved[screen]) {
        const name = state.list.screens.find((s) => s.id === screen)?.name;
        this.s.system(`${name} changed after you approved it, so it needs your approval again`);
      }
      delete state.approved[screen];
      if (!state.draw.includes(screen)) state.draw.push(screen);
    }
    state.unseen = state.unseen.filter((id) => state.approved[id]);
    // A turn without a new version answered a question. A first version that was not drawn is still open.
    const { drawings = [], changes = [], ask } = state.turn ?? {};
    const open = drawings.filter((d) => {
      const last = this.newest(state, d.screen)?.version ?? 0;
      return ask ? !last : last < d.version;
    });
    const asked = (changes[0] ?? drawings[0])?.screen;
    // A build that waits for nobody asks for it again in its next round, so a version that never comes ends too.
    if (open.length && !run.auto) state.turn = { drawings: open };
    else delete state.turn;
    const show = drew.filter((v) => v.screen === asked).at(-1) ?? drew[0];
    if (show) state.shown = { screen: show.screen, version: show.version };
    state.rounds++;
    this.changed(run);
  }

  // The next round of a build that waits for nobody. False when the design is as good as it gets.
  round(run: ChatRun) {
    const state = this.state(run);
    if (state.rounds < AUTO_ROUNDS) {
      const drawings = this.waiting(state).map((id) => this.drawing(state, id));
      // A version from before this run is not one to check.
      const again = drawings.some((d) => this.own(state, d.screen));
      state.turn = { drawings, ...(again && { ask: { text: CHECK_YOURSELF, notes: [] } }) };
      this.changed(run);
      return true;
    }
    delete state.turn;
    for (const id of this.waiting(state)) {
      const best = this.own(state, id);
      if (best) state.approved[id] = best.version;
      state.unseen.push(id);
    }
    this.changed(run);
    return false;
  }

  // The screens for the recap of a build that did not wait for you.
  unseen(run: ChatRun) {
    if (!run.auto || !run.design) return [];
    const state = this.state(run);
    const names = [...new Set(state.unseen)].flatMap((id) => {
      const name = state.list.screens.find((s) => s.id === id)?.name;
      if (!name) return [];
      return state.approved[id] ? [`${name}, version ${state.approved[id]}`] : [`${name}: no design was drawn`];
    });
    return state.listed ? names : [...names, state.reason];
  }

  // What the spec turn is told, and when it was first asked.
  specPrompt(run: ChatRun) {
    if (!run.design) return buildStartPrompt(run.what);
    const state = this.state(run);
    state.specFrom ??= Date.now();
    this.changed(run);
    const approved = this.approved(state);
    return approved.length ? designedSpecPrompt(run.what, run.design.slug, approved) : buildSpecPrompt(run.what);
  }

  private approved(state: SavedDesign) {
    return state.list.screens.flatMap((screen) =>
      state.approved[screen.id] ? [{ screen, version: state.approved[screen.id] }] : [],
    );
  }

  // The folder a spec written from approved versions names.
  specDir(run: ChatRun) {
    return run.design && this.approved(this.state(run)).length ? designDir(run.design.slug) : null;
  }

  specFrom(run: ChatRun) {
    return run.design ? this.state(run).specFrom : undefined;
  }

  // The screens of the design a spec names, for the files of its tasks.
  screens(run: ChatRun, markdown: string) {
    if (run.design) return this.state(run).list.screens;
    const slug = specDesign(markdown);
    return (slug && readState(this.s.cwd, slug)?.list.screens) || [];
  }

  // Puts back every version a turn removed or changed. takes: the turn of a message of yours that ended well, whose
  // changes stay.
  guard(run: ChatRun, takes = false) {
    if (!run.design) return;
    const { slug } = run.design;
    const state = this.state(run);
    const { list, versions, turn } = state;
    const stays = takes && Boolean(turn?.changes?.length);
    if (!stays) this.dropNew(slug, state, turn?.touched);
    const back = versions.filter(({ screen, version }) => {
      try {
        const now = stays && changedVersion(this.s.cwd, slug, screen, version);
        return !(now && 'data' in now) && restoreVersion(this.s.cwd, slug, screen, version);
      } catch (err) {
        log('build', 'design version', err);
        return false;
      }
    });
    if (!back.length) return;
    const names = back.map((v) => `${list.screens.find((s) => s.id === v.screen)?.name} version ${v.version}`);
    this.s.system(`Put back ${names.join(', ')}: an earlier version stays as it was`);
    this.changed(run);
  }

  private find(state: SavedDesign, screen: string, version: number) {
    const found = state.versions.find((v) => v.screen === screen && v.version === version);
    if (!found) throw new Error('This design has no such version');
    return found;
  }

  show(run: ChatRun, { screen, version }: Omit<Act<'show'>, 'op'>) {
    const state = this.state(run);
    this.find(state, screen, version);
    state.shown = { screen, version };
    this.changed(run);
  }

  note(run: ChatRun, { screen, version, notes }: Omit<Act<'notes'>, 'op'>) {
    const state = this.state(run);
    this.find(state, screen, version);
    state.notes = state.notes.filter((n) => n.screen !== screen || n.version !== version);
    if (notes.length) state.notes.push({ screen, version, notes });
    this.changed(run);
  }

  notesOn(run: ChatRun, at: { screen: string; version: number }) {
    return this.state(run).notes.find((n) => n.screen === at.screen && n.version === at.version)?.notes ?? [];
  }

  // turns: a turn of the build runs. The screens it draws wait for it.
  approve(run: ChatRun, { screen, version }: Omit<Act<'approve'>, 'op'>, turns = false) {
    const state = this.state(run);
    const name = state.list.screens.find((s) => s.id === screen)?.name;
    const drawn = this.busy(run, turns);
    // What a turn that was cut off left half done is not what you see.
    if (!turns) this.guard(run);
    if (drawn.includes(screen)) throw new Error(`${name} is being drawn. Approve it once that is done`);
    const { problem } = this.find(state, screen, version);
    const got = readVersion(this.s.cwd, run.design?.slug ?? '', screen, version);
    const why = 'problem' in got ? problemOf(got.problem) : problem;
    if (why) throw new Error(why);
    state.approved[screen] = version;
    state.unseen = state.unseen.filter((id) => id !== screen);
    if (!state.draw.includes(screen)) state.draw.push(screen);
    const waiting = this.waiting(state).filter((id) => !drawn.includes(id));
    const next = waiting.flatMap((id) => this.newest(state, id) ?? [])[0];
    state.shown = next ? { screen: next.screen, version: next.version } : { screen, version };
    if (!turns) this.dropDone(run);
    this.changed(run);
    this.s.system(`Approved ${name} version ${version}`);
  }

  // The newest version of every screen. Returns the names of those that have none.
  approveAll(run: ChatRun, turns: boolean) {
    const state = this.state(run);
    const drawn = this.busy(run, turns);
    return this.waiting(state).flatMap((id) => {
      const best = this.own(state, id);
      if (!best || drawn.includes(id)) return [state.list.screens.find((s) => s.id === id)?.name ?? id];
      this.approve(run, { screen: id, version: best.version }, turns);
      return [];
    });
  }

  // "Approve" or "Approve Memory", typed: the shown version of that screen.
  named(run: ChatRun, text: string) {
    const m = /^approve(?:\s+(.+?))?\s*[.!]?$/i.exec(text.trim());
    if (!m) return null;
    const state = this.state(run);
    const id = m[1]
      ? state.list.screens.find((s) => s.name.toLowerCase() === m[1].toLowerCase())?.id
      : state.shown?.screen;
    if (!id) return null;
    if (state.shown?.screen === id) return state.shown;
    const best = this.usable(state, id);
    return best ? { screen: id, version: best.version } : null;
  }

  // A turn that was cut off is not sent again once you approved what it draws.
  dropDone(run: ChatRun) {
    if (!run.design) return;
    const state = this.state(run);
    if (!state.turn) return;
    const { drawings, changes = [] } = state.turn;
    if ([...drawings, ...changes].every((d) => state.approved[d.screen])) this.dropTurn(run, state);
  }

  // What a turn that is given up may have written is no version.
  private dropTurn(run: ChatRun, state: SavedDesign) {
    if (run.design) this.dropNew(run.design.slug, state, state.turn?.drawings);
    delete state.turn;
  }

  private dropNew(slug: string, state: SavedDesign, drawn: { screen: string; version: number }[] = []) {
    for (const { screen, version } of drawn)
      if (!state.versions.some((v) => v.screen === screen && v.version === version))
        dropVersion(this.s.cwd, slug, screen, version);
  }
}
