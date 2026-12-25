import { randomUUID } from 'node:crypto';

// Questions to an app that wait for its answer, for ms at most. Null when it did not answer; a late answer is dropped.
export function answers<R extends { id: string }>(ms: number) {
  const pending = new Map<string, (r: R | null) => void>();
  return {
    ask(send: (id: string) => void) {
      const id = randomUUID();
      return new Promise<R | null>((ok) => {
        const done = (r: R | null) => {
          clearTimeout(timer);
          pending.delete(id);
          ok(r);
        };
        const timer = setTimeout(() => done(null), ms);
        pending.set(id, done);
        send(id);
      });
    },
    answer: (r: R) => pending.get(r.id)?.(r),
  };
}
