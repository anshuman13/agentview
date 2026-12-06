import { errText } from '../../../shared/util.js';
import { log } from '../log.js';
import type { AgentSession } from './session.js';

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

  async pickUpConnectors() {
    try {
      if (await this.s.driver.pickUpConnectors?.().catch(() => false)) await this.refresh();
    } catch (err) {
      log('mcp', `connector refresh failed in chat ${this.s.id}`, err);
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
