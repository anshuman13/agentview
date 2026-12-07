import { useEffect, useRef, useState } from 'react';
import type { ConnectorGroup, McpServer } from '../../../shared/protocol';
import { getState, send, notice } from '../app/store';
import { fetchMcpConnectors, fetchMcpGroups, fetchMcpProbe, saveMcpGroup, setMcpConnector } from './opsApi';
import type { Group } from './mcpHelpers';

// The probed server list and the chat's provider's connector groups; load reconnects connectors that were logged in meanwhile.
export function useMcpProbe(account: string, id: string, connectors: boolean) {
  const [probed, setProbed] = useState<McpServer[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(0);
  const [error, setError] = useState('');
  const [groups, setGroups] = useState<ConnectorGroup[]>([]);
  const seq = useRef(0);
  const loadConnectors = (refresh: boolean, current = () => true) =>
    fetchMcpConnectors(id, refresh).then(
      (g) => {
        if (!current() || !Array.isArray(g)) return;
        setGroups(g);
        // A connector logged in on claude.ai after the chat started only shows up once the chat reconnects it.
        const loggedIn = new Set(
          g
            .filter((x) => x.account === account)
            .flatMap((x) => x.connectors)
            .filter((c) => c.status === 'connected')
            .map((c) => c.id),
        );
        for (const m of getState().session.mcp)
          if (m.type === 'claudeai' && m.status === 'needs-auth' && loggedIn.has(m.name))
            send({ type: 'mcp_reconnect', name: m.name });
      },
      () => undefined,
    );
  const load = (refresh = false) => {
    const n = ++seq.current;
    setBusy(true);
    setError('');
    send({ type: 'mcp_status' });
    if (connectors) void loadConnectors(refresh, () => n === seq.current);
    fetchMcpProbe(refresh)
      .then(
        (p) => {
          if (n !== seq.current) return;
          if (Array.isArray(p)) {
            setProbed(p);
            setAt(Date.now());
          } else setError(p?.error ?? 'Probe failed');
        },
        (e) => n === seq.current && setError(e.message),
      )
      .finally(() => n === seq.current && setBusy(false));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: id is the trigger: another chat probes again
  useEffect(() => load(), [id]);
  // After Connect opens claude.ai, ClaudeAiLogin asks for fresh connector lists until the login shows up.
  // biome-ignore lint/correctness/useExhaustiveDependencies: listens again when the account or chat changes
  useEffect(() => {
    if (!connectors) return;
    const recheck = () => void loadConnectors(true);
    window.addEventListener('agentview:mcp-connectors', recheck);
    return () => window.removeEventListener('agentview:mcp-connectors', recheck);
  }, [connectors, account, id]);
  const toggle = (connectorId: string, enabled: boolean) =>
    setMcpConnector(id, connectorId, enabled).then(
      ({ ok }) => (ok ? loadConnectors(true) : notice('This connector cannot be turned on or off here')),
      (e) => notice(`Could not change the connector: ${e.message}`),
    );
  return { probed, busy, at, error, groups, load, toggle };
}

export function useMcpGroups() {
  const [groups, setGroups] = useState<Record<string, Group | 'hidden'>>({});
  useEffect(() => {
    fetchMcpGroups().then(
      (g) => g && typeof g === 'object' && setGroups(g),
      () => undefined,
    );
  }, []);
  const setGroup = (service: string, group: Group | 'hidden' | 'shown') => {
    const before = groups;
    setGroups((g) => {
      const { [service]: _, ...rest } = g;
      return group === 'shown' ? rest : { ...rest, [service]: group };
    });
    saveMcpGroup(service, group).then(
      (g) => {
        setGroups(g);
        window.dispatchEvent(new Event('agentview:mcp-groups'));
      },
      (e) => {
        setGroups(before);
        notice(`Could not save the group: ${e.message}`);
      },
    );
  };
  return { groups, setGroup };
}
