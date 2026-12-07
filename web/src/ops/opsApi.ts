import type {
  ConnectorGroup,
  DeployJob,
  PullRequest,
  PullRequestDetail,
  Repo,
  ReviewFindings,
} from '../../../shared/protocol';
import { apiUrl, fetchJson, postJson, SLOW_READ_MS } from '../app/api';
import { api, chatPath } from '../app/store';
import type { Group } from './mcpHelpers';

const get = <T>(path: string) => fetchJson<T>(api(path), undefined, SLOW_READ_MS);

const q = encodeURIComponent;

export const fetchDeployJob = (id: string) => fetch(api(`/api/deploy/job/${id}`)).then((r) => r.json());

export const fetchDeployStatus = (app: string) =>
  fetch(api(`/api/deploy/status${app ? `?app=${q(app)}` : ''}`)).then((r) => r.json());

// The chat's provider's connector groups: claude.ai connectors per Claude account, or Codex's ChatGPT apps.
export const fetchMcpConnectors = (chat: string, refresh: boolean) =>
  get<ConnectorGroup[]>(`/api/mcp/connectors?chat=${q(chat)}${refresh ? '&refresh=1' : ''}`);

export const setMcpConnector = (chat: string, id: string, enabled: boolean) =>
  postJson<{ ok: boolean }>(chatPath(`/api/mcp/connectors?chat=${q(chat)}`), { id, enabled });

export const fetchMcpProbe = (refresh: boolean) =>
  fetch(api(`/api/mcp/probe${refresh ? '?refresh=1' : ''}`)).then((r) => r.json());

// A server's logo from its own site (server/src/integrations/mcpIcons.ts); 404 when there is none.
export const mcpIconUrl = (name: string, url?: string) =>
  apiUrl(
    `/api/mcp/icon?name=${encodeURIComponent(name)}${url?.startsWith('http') ? `&url=${encodeURIComponent(url)}` : ''}`,
  );

export const fetchMcpGroups = () => fetch(api('/api/mcp/groups')).then((r) => r.json());

export const saveMcpGroup = (service: string, group: string) =>
  postJson<Record<string, Group | 'hidden'>>(chatPath('/api/mcp/groups'), { service, group });

export const addMcp = (name: string) => postJson<unknown>(chatPath(`/api/mcp/add?name=${q(name)}`));

export const loginMcp = (name: string) => postJson<{ authUrl?: string }>(chatPath(`/api/mcp/login?name=${q(name)}`));

export const callMcp = (server: string, tool: string, args: unknown) =>
  postJson<{ text: string; isError: boolean }>(chatPath('/api/mcp/call'), { server, tool, args });

export const openUrl = (url: string, browser: string) => postJson<unknown>(chatPath('/api/open'), { url, browser });

export const pasteText = (name: string, text: string) =>
  fetchJson<{ path: string }>(api(`/api/paste?name=${q(name)}`), {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: text,
  });

export const fetchRepos = () => fetchJson<Repo[]>(apiUrl('/api/repos'));

export const runDeploy = (app: string, env: string, ref: string | undefined) =>
  postJson<DeployJob>(chatPath('/api/deploy/run'), { app, env, ref });

export const rollbackDeploy = (app: string, env: string, sha: string) =>
  postJson<DeployJob>(chatPath('/api/deploy/rollback'), { app, env, sha });

export const fetchFindings = (target: string) => get<ReviewFindings | null>(`/api/findings?target=${q(target)}`);

export const dismissFinding = (target: string, key: string) =>
  postJson<ReviewFindings | null>(chatPath('/api/findings/dismiss'), { target, key });

export const fetchPulls = (fresh: boolean) => get<PullRequest[]>(`/api/gh/prs${fresh ? '?fresh=1' : ''}`);

export const fetchPull = (number: number) => get<PullRequestDetail>(`/api/gh/pr/${number}`);

export const actOnPull = (number: number, action: string, body: object) =>
  postJson(chatPath(`/api/gh/pr/${number}/${action}`), body);

export const fixPull = (number: number, name: string, url: string) =>
  postJson<{ cwd: string; text: string }>(chatPath(`/api/gh/pr/${number}/fix`), { name, url });
