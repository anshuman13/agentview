import { errText } from '../../../../shared/util.js';
import { log } from '../../log.js';

type Holder = { exited: Promise<unknown>; kill(): void };

// macOS lets go when the host is gone, also after a crash.
const caffeinate = (): Holder => {
  const p = Bun.spawn(['/usr/bin/caffeinate', '-i', '-w', String(process.pid)], {
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'ignore',
  });
  p.unref();
  return p;
};

// Keeps this Mac from going to sleep by itself. It is separate from "Keep Mac awake" in the menu bar app, so it also holds
// when you switch that off. A closed lid still puts a laptop to sleep.
export class Awake {
  private holder: Holder | undefined;

  constructor(private hold: () => Holder = caffeinate) {}

  keep(on: boolean) {
    if (process.platform !== 'darwin' || on === Boolean(this.holder)) return;
    if (!on) {
      const { holder } = this;
      this.holder = undefined;
      return holder?.kill();
    }
    try {
      const holder = this.hold();
      this.holder = holder;
      // One that was stopped by something else is started again at the next check.
      void holder.exited.then(() => {
        if (this.holder === holder) this.holder = undefined;
      });
    } catch (err) {
      log('night', `could not keep the Mac awake: ${errText(err)}`);
    }
  }
}
