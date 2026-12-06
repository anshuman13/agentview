import { errText } from '../../../shared/util.js';
import { log } from '../log.js';
import type { AgentSession } from './session.js';

const PICKUP_LIMIT_MS = 5000;

export class Mcp {
  constructor(private s: AgentSession) {}

  async refresh() {
    const list = await this.s.driver.mcpStatus();
    // AgentView's own server is not one the user manages.
    if (list) this.s.setSession({ mcp: list.filter((m) => m.name !== 'agentview') });
  }

  async reconnect(name: string) {
    await this.s.driver
      .reconnectMcp(name)
      .catch((err) => this.s.system(`Reconnecting ${name} failed: ${errText(err)}`));
    await this.refresh();
  }

  // A prompt waits for this, so a hung MCP request must not hold it (or the prompts behind it) for long.
  async pickUpConnectors() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((r) => (timer = setTimeout(r, PICKUP_LIMIT_MS, 'late')));
    const pickup = (async () => {
      if (await this.s.driver.pickUpConnectors?.().catch(() => false)) await this.refresh();
    })();
    try {
      if ((await Promise.race([pickup, late])) === 'late')
        log('mcp', `connector pickup in chat ${this.s.id} took over ${PICKUP_LIMIT_MS} ms, sending anyway`);
    } catch (err) {
      log('mcp', `connector refresh failed in chat ${this.s.id}`, err);
    } finally {
      clearTimeout(timer);
    }
  }

  async toggle(name: string, enabled: boolean) {
    await this.s.driver
      .toggleMcp(name, enabled)
      .catch((err) => this.s.system(`${enabled ? 'Enabling' : 'Disabling'} ${name} failed: ${errText(err)}`));
    await this.refresh();
  }

  async add(name: string, def: unknown) {
    const r = await this.s.driver.addMcp(name, def);
    await this.refresh();
    return r;
  }

  login(name: string) {
    return this.s.driver.loginMcp(name);
  }
}
