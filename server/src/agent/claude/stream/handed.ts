import { randomUUID, type UUID } from 'node:crypto';

// The CLI's report on one message, by the uuid it was sent with. The SDK's types leave it out.
export type Lifecycle = { type: 'command_lifecycle'; command_uuid: string; state: string };

// `sent`: the CLI has not reported it yet. `gone`: taken back, or lost with its process. `read` never changes again.
type Message = { uuid: UUID; next: boolean; state: 'sent' | 'queued' | 'read' | 'gone' };

const ANSWER_TIMEOUT = 10_000;

// Follows the messages handed to the CLI until it reads them.
export class Handed {
  private messages = new Map<string, Message>();
  private waiters = new Set<() => void>();

  track(id: string, next: boolean) {
    const uuid = randomUUID();
    this.messages.set(id, { uuid, next, state: 'sent' });
    return uuid;
  }

  // Returns the message the report is about, so its bubble can stop waiting once it is read.
  note(msg: Lifecycle) {
    const found = [...this.messages].find(([, m]) => m.uuid === msg.command_uuid);
    if (!found) return undefined;
    const [id, m] = found;
    if (msg.state === 'queued' && m.state !== 'read') m.state = 'queued';
    else if (msg.state === 'started' || msg.state === 'completed') m.state = 'read';
    else if (msg.state === 'cancelled' && m.state !== 'read') m.state = 'gone';
    this.wake();
    return { id, state: m.state };
  }

  // The CLI process ended; what it had not read is not with anyone.
  lost() {
    for (const m of this.messages.values()) if (m.state !== 'read') m.state = 'gone';
    this.wake();
  }

  read(id: string) {
    return this.messages.get(id)?.state === 'read';
  }

  // The uuid the CLI saved a message under: the one it was sent with, or for a message from the transcript its own id
  // without the number of its block.
  uuidOf(id: string) {
    return this.messages.get(id)?.uuid ?? id.replace(/:\d+$/, '');
  }

  // Whether a message sent for the next step still waits for it.
  get waiting() {
    return [...this.messages.values()].some((m) => m.next && m.state === 'queued');
  }

  // Takes a message back with `cancel`; false when it was already read. The CLI also answers no for a message it has
  // not queued yet, so the request waits for that.
  async takeBack(id: string, cancel: (uuid: UUID) => Promise<boolean>) {
    const m = this.messages.get(id);
    if (!m) return false;
    if (m.state === 'sent') await this.reported(m);
    if (m.state === 'queued' && (await cancel(m.uuid))) m.state = 'gone';
    return m.state === 'gone';
  }

  private reported(m: Message) {
    return new Promise<void>((resolve, reject) => {
      const done = () => {
        if (m.state === 'sent') return;
        clearTimeout(timer);
        this.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(() => {
        this.waiters.delete(done);
        reject(new Error('Claude has not received the message yet'));
      }, ANSWER_TIMEOUT);
      this.waiters.add(done);
    });
  }

  private wake() {
    for (const done of [...this.waiters]) done();
  }
}
