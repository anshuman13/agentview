import path from 'node:path';
import type { ChatEvent, RewindPreview } from '../../../shared/protocol.js';
import { errText } from '../../../shared/util.js';
import type { History } from '../agent/types.js';
import { type KeptFile, hashOf, keepFile, putBack, untouched } from '../workspace/kept/files.js';
import { type WentBack, backStore } from './backStore.js';
import type { AgentSession } from './session.js';

const NO_LIST = 'Can’t go back: it can’t be seen right now which files change';

// Takes the chat and its files back to before a message. The agent's saved conversation stays whole until the next
// message goes on from there, so until then Undo brings both back, also after a restart.
export class GoBack {
  private kept: WentBack | null = null;
  // The session it is saved under.
  private session = '';
  // The messages from before going back, while the app runs.
  private was: ChatEvent[] | null = null;
  private busy = false;

  constructor(private s: AgentSession) {}

  // The messages from here on are not in the chat.
  get from() {
    return this.kept?.at ?? Number.POSITIVE_INFINITY;
  }

  get pending() {
    return this.kept !== null;
  }

  private async changed(id: string) {
    const r = await this.s.driver.rewind(id, true).catch((e) => ({ canRewind: false, error: errText(e) }) as const);
    if (!r.canRewind) return { error: r.error ?? 'no checkpoint for that prompt' };
    // A list the agent leaves out is an error: only an empty one means that no files changed.
    if (!r.filesChanged) return { error: 'the agent gave no list' };
    return { ...r, files: r.filesChanged.map((f) => path.resolve(this.s.cwd, f)) };
  }

  async preview(id: string): Promise<RewindPreview> {
    const r = await this.changed(id);
    if (!('files' in r)) return r;
    return {
      files: r.files.map((f) => path.relative(this.s.cwd, f)),
      insertions: r.insertions ?? 0,
      deletions: r.deletions ?? 0,
      ...(r.note && { note: r.note }),
    };
  }

  // One at a time: a second tap must not take the half-changed files for the ones to keep.
  private async alone(act: () => Promise<void>) {
    if (this.busy) throw new Error('The chat is already going back');
    this.idle();
    this.busy = true;
    try {
      await act();
    } finally {
      this.busy = false;
    }
  }

  private idle() {
    if (this.s.state.session.running) throw new Error('Stop the agent before you go back');
    if (this.s.state.session.readOnly) throw new Error('This chat can only be read');
  }

  // `events` is the whole chat.
  go(id: string, events: ChatEvent[]) {
    return this.alone(async () => {
      const { sessionId } = this.s.state.session;
      const at = events.findIndex((e) => e.id === id);
      const prompt = events[at];
      if (prompt?.kind !== 'user' || !sessionId) throw new Error('That message is not in this chat');
      const list = await this.changed(id);
      if (!('files' in list)) throw new Error(`${NO_LIST} (${list.error})`);
      const point = await this.s.driver.pointBefore(id);
      const now = await Promise.all(list.files.map(keepFile));
      this.idle();
      const before = this.kept;
      const files = [...(before?.files ?? []), ...now.filter((f) => !before?.files.some((b) => b.path === f.path))];
      const kept: WentBack = { point, id, text: prompt.text, at: prompt.at, files };
      backStore.keep(sessionId, kept);
      await this.rewindFiles(id, now).catch((err) => {
        if (before) backStore.keep(sessionId, before);
        else backStore.forget([sessionId]);
        throw err;
      });
      for (const f of files) f.left = await hashOf(f.path);
      backStore.keep(sessionId, kept);
      this.was ??= events;
      this.kept = kept;
      this.session = sessionId;
      this.s.driver.goTo(point);
      this.s.log.show(events.slice(0, at), this.s.waiting.queued);
      this.tell(files);
    });
  }

  private async rewindFiles(id: string, now: KeptFile[]) {
    const r = await this.s.driver.rewind(id).catch((e) => ({ canRewind: false, error: errText(e) }));
    if (r.canRewind) return;
    for (const f of now) await putBack(f);
    throw new Error(`Can’t go back: ${r.error ?? 'the files could not be changed back'}`);
  }

  private tell(files: KeptFile[]) {
    const { kept } = this;
    this.s.setSession({ wentBack: kept && { id: kept.id, text: kept.text, files: kept.files.length } });
    for (const f of files) this.s.noteFile(path.relative(this.s.cwd, f.path), 'tool');
  }

  undo() {
    return this.alone(async () => {
      const { kept } = this;
      if (!kept || !this.s.state.session.wentBack) throw new Error('This can no longer be undone');
      for (const f of kept.files)
        if (!(await untouched(f)))
          throw new Error(`Can’t undo: ${path.relative(this.s.cwd, f.path)} was changed after you went back`);
      const events = this.was ?? (await this.s.driver.loadHistory())?.events;
      if (!events) throw new Error('Can’t undo: the messages could not be read');
      this.idle();
      for (const f of kept.files) await putBack(f);
      this.s.driver.goTo(null);
      this.forget();
      const said = events.filter((e) => e.kind !== 'user' || !e.queued);
      this.s.log.show(said, this.s.waiting.queued);
      this.tell(kept.files);
    });
  }

  private forget() {
    backStore.forget([this.session]);
    this.kept = null;
    this.was = null;
  }

  // A message was sent, so there is no way to undo it.
  leave() {
    if (this.s.state.session.wentBack) this.s.setSession({ wentBack: null });
  }

  // The agent's conversation goes on from the earlier point.
  left() {
    if (!this.kept) return;
    this.s.review.dropFrom(this.kept.at);
    this.forget();
  }

  // The history of a chat that went back, up to there. Without the message in it the chat has gone on since.
  load(h: History, sessionId: string | null): History {
    const kept = this.kept ?? (sessionId ? backStore.read(sessionId) : null);
    if (!kept || !sessionId) return h;
    const own = (e: ChatEvent) => e.id === kept.point.prompt || e.id.startsWith(`${kept.point.prompt}:`);
    const at = h.events.findIndex((e) => e.kind === 'user' && own(e));
    if (at < 0) {
      backStore.forget([sessionId]);
      this.kept = null;
      return h;
    }
    this.kept = kept;
    this.session = sessionId;
    this.s.driver.goTo(kept.point);
    this.tell([]);
    return { ...h, events: h.events.slice(0, at) };
  }
}
