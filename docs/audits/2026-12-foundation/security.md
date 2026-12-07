# Security findings

Scope: how the server (:7777) and hub (:7790) decide who may call them (`shared/node/access.ts`,
`server/src/index.ts` `handle`, `assistant/src/server.ts` `handle`), every route table in `server/src/http/*Routes.ts`
and `assistant/src/routes/*.ts`, the file routes (`server/src/workspace/files.ts`, `paths.ts`, `http/web.ts`,
`http/body.ts`, hub `routes/backups.ts`), the routes that run commands or start agents (terminals, jobs, worktrees,
folders, open, MCP probe and call), the Chrome relay, the Vite dev proxy, the web page's CSP and markdown rendering,
push notifications (`shared/node/ntfy.ts`), and secrets in `~/.agentview` state files and logs. Done alone, by reading
code; the one repro ran the real gate functions from `shared/node/access.ts` in a scratch script under `/tmp`, and the
secret scan read `~/.agentview` without writing to it. Not covered: the Android and desktop clients' own storage
(areas 5 and 6), Slack and Gmail token handling (`assistant/src/slack` and `assistant/src/calendar/gmail.ts` are
frozen) and the NetBird account's own access rules, which live outside the repo.

The model the code implements: both servers listen only on loopback and this Mac's own NetBird addresses, and accept a
request only from loopback or an address `netbird status` lists as a peer. Anyone who passes that gate is fully
trusted: there is no login, and a peer can start chats, open terminals and read any chat. The findings below are the
places where that gate can be passed by someone it was meant to keep out, or where a guard inside it promises more than
it does.

## Findings

### SEC-01: the Vite dev server opens the whole API, terminals included, to the local network

- Status: `dropped`, gate proven by unit test in 69e0da0a8. The Vite dev server drops every socket whose address is
  not this Mac or an allowed peer on `connection`, before a request is read (`refuseStrangers` in `web/peerGate.ts`,
  wired in `web/vite.config.ts`), so a LAN device never reaches the proxy. `web/peerGate.test.ts` shows `192.168.1.50`
  and a socket with no address dropped, `127.0.0.1` and `::1` kept, and an address the gate throws on dropped; it
  failed with the drop disabled. The same commit passes `xfwd: true` on the `/ws` proxy, so the server sees the real
  peer there too (SEC-04 covers which peers that is). The original reading follows.
- Harm: `data loss`. Anyone on the same Wi-Fi can run commands on this Mac (`POST /api/terms`, prompts over `/ws`) and
  read every chat while `bun run dev` is running.
- Frozen: no.
- Where: `web/vite.config.ts:120` (`host: true` listens on every interface), `web/vite.config.ts:123` (`/api` proxied
  from loopback with `xfwd`), `web/vite.config.ts:124` (`/ws` proxied from loopback without it),
  `server/src/index.ts:208` (the peer check uses the socket address, which is loopback for every proxied request),
  `shared/node/access.ts:150` (`requester` takes `X-Forwarded-For` as the address but nothing gates on it).
- Reproduce: a device on the LAN sends `GET http://<mac-lan-ip>:5173/api/sessions` with `Host: localhost:5173`. Vite
  always accepts `localhost` as a host and proxies to `localhost:7777`; the server sees a loopback socket, so
  `allowedPeer` passes, and `allowedRequest` passes because the Host is `localhost` and a non-browser client sends no
  Origin. The scratch run of the real gate functions (`bun /tmp/secaudit/gate.ts`) printed
  `socket peer ok: true ip: 192.168.1.50 ip is peer: false` and `request ok with Host localhost:5173: true`. `/ws`
  carries no forwarded address at all, so the socket is treated as this Mac.
- Fix: in `handle`, refuse when the forwarded address (`ip`) is not an allowed peer, and forward the address on `/ws`
  too (`xfwd: true`); also bind Vite to the same `listenHosts()` the servers use instead of `host: true`. One commit,
  with a unit test on the gate (loopback socket, LAN forwarded address, expect refused).

### SEC-02: push notifications send chat text to a public ntfy.sh topic guarded only by its name

- Status: `confirmed` (code path read end to end), fixed c02749a64, 5d85122e3 and 473bf023a. Off on this Mac: `~/.agentview/observe.json` does not exist and
  `AGENTVIEW_NTFY` is unset, so nothing was sent during the audit.
- Harm: `data loss` (reading chats). Anyone who knows or guesses the topic name can subscribe and read every push.
- Frozen: no.
- Where: `shared/node/ntfy.ts:17` (a bare topic becomes `https://ntfy.sh/<topic>`, no auth header),
  `server/src/integrations/notify.ts:34` (title with the folder name, chat title as subtitle, first sentence of the
  last message as body), `server/src/integrations/notify.ts:40` (build and job titles and their reason).
- Reproduce: read the two functions; ntfy.sh topics without an access token are readable by anyone who subscribes to
  the same name, and the topic is not checked for length or randomness.
- Fix: send an `Authorization: Bearer` header when `observe.json` holds an ntfy token, and when it does not, push only
  the title with no chat text. A short topic name (under about 20 characters) logs a warning at start.
- Fixed: c02749a64 (bearer token, title only without one). The short-topic warning came later in
  5d85122e3: `topicWarning` in `shared/node/ntfy.ts` returns a warning for a public ntfy.sh topic under 20 characters
  without `ntfyToken`, and the server logs it at start.
- Follow-up: the warning decoded a bare topic, so a bare name with `%` (`ab%zz`) threw a `URIError` and the startup
  "push on" line was never printed. 473bf023a measures a bare name as written, decodes
  only a URL path and measures a bad escape there raw.

### SEC-03: the file viewer's credential guard is a short deny list that misses most credential files

- Status: `confirmed` (code path read end to end), fixed b4bbf8f16.
- Harm: `wrong result`. A NetBird peer can already run commands (SEC-04), so this gives an attacker nothing new; the
  harm is that the guard reads as a boundary and is not one. It also means any future weaker client (a read-only
  share, the phone's read-only mode) inherits the gap.
- Frozen: no.
- Where: `server/src/workspace/files.ts:131` (`DENIED` holds `.ssh`, `.gnupg`, `.aws`, `.netrc`, `.config/gcloud`),
  `server/src/workspace/files.ts:136` (`viewPath` accepts any absolute or `~` path outside those),
  `server/src/workspace/files.ts:193` (the write check for files outside the project runs only when the path given is
  absolute, so a relative path through a symlink inside the project writes wherever the link points).
- Reproduce: `GET /api/file?path=~/.codex/auth.json` (Codex login tokens), `~/.agentview/openrouter.json` (the
  OpenRouter key, mode 0600 but read by the server itself), `~/.docker/config.json`, `~/.kube/config`, `~/.npmrc`,
  `~/.config/gh/hosts.yml`: none of them match a `DENIED` entry, so `readFileWithOriginal` returns their content.
- Fix: replace the deny list with an allow list (the chat's folder, the workspace roots and the ask folders, the same
  set `allowedFolder` already names) and apply the same resolved-path check to reads and to relative writes.
- Fixed: `b4bbf8f16`, test first in `server/src/workspace/files.test.ts`.

### SEC-04: every NetBird peer this Mac can see gets full control, with no per-device allow list

- Status: `fixed 7b1517d0c` (the fix narrows access; whether the network is shared stays unchecked). The code path is
  read end to end; whether anyone other than the owner's own devices is listed depends on the NetBird account's access
  rules, which were not inspected (they are outside the repo and private). `~/.agentview/peers.json`, a list of
  NetBird names read on every request by the server and the hub, now limits non-loopback peers to those names
  (missing: today's behaviour; not a list: only this Mac). `shared/node/access.test.ts` failed first.
- Harm: `data loss`. A peer can open terminals, start agents in any workspace repo, read every chat and the whole hub
  database (tasks, meetings, wiki, mail and Slack summaries) through `/changes`.
- Frozen: no.
- Where: `shared/node/access.ts:50` (the peer set is every `netbirdIp` in `netbird status --json`),
  `shared/node/access.ts:86` (`allowedPeer`), `assistant/src/server.ts:52` (the hub trusts the same set).
- Reproduce: `netbird status --json | jq '.peers.details | length'` on a Mac in a shared or team NetBird network
  counts devices that each pass `allowedPeer`.
- Fix: an optional `peers` list of NetBird names in settings (and hub config); when set, `allowedPeer` also requires
  `peerName(addr)` to be in it. Spec-sized only if the settings UI is wanted; the check itself is one commit.

## Checked and found sound

- Listen addresses: loopback and this Mac's own NetBird addresses only, never a wildcard (`shared/node/access.ts:154`);
  the 5173 redirect listener uses the same list. The Chrome relay binds `127.0.0.1`, needs a token path and refuses
  any request with an Origin (`server/src/chrome/relay.ts:109`). The agent host socket lives in `~/.agentview`, which
  is mode 0700.
- Browser pages: the Host check (`allowedHostHeader`) blocks DNS rebinding; a cross-site `fetch`, form POST or
  WebSocket carries a foreign Origin and is refused (`allowedRequest`). Cross-site top-level GET navigations pass by
  design; the `ANY` routes that change state (`/api/sessions/pins`, `/api/sessions/seen`, `/api/questions/resolved`)
  change it only on POST or DELETE, and `/api/mcp/probe` starts project MCP servers only when Claude Code approved
  them (`server/src/agent/claude/mcp/mcp.ts:145`).
- The hub refuses every browser origin except the bundled app's (`assistant/src/server.ts:43`).
- Rendering untrusted text: chat markdown escapes raw HTML, allows only `http(s)` and `mailto` links and turns images
  into links (`web/src/chat/transcript/md.ts:46`); mermaid runs with `securityLevel: 'strict'`; sketches render in
  `sandbox=""` srcdoc frames; `/api/image` sends `default-src 'none'` and `nosniff`, so an SVG cannot run script; the
  web build ships a CSP with `script-src 'self'` (`web/csp.ts`).
- Sanitizer tests: `web/src/chat/transcript/md.test.ts` runs raw `<img onerror>`, `<script>`, `<svg onload>`,
  `javascript:` and `data:` links, reference links and images, a fence `lang` and a mermaid `data-src` with quotes and
  `>` through `md`, `mdNoFiles` and `renderBlocks` (the three paths into `dangerouslySetInnerHTML` in `Chat.tsx`) and
  checks no emitted tag has a handler, a non-web URL or a running element. `clean()` cases in
  `web/src/workspace/docs/markdownRender.test.ts` cover `on*` and `style` attributes, `<svg onload>`, `<iframe>`,
  `<form>`, `<script>` and `javascript:`, `data:` and `//` hrefs and image sources. No payload got through, so there is
  no SEC finding. Bun has no DOM, so those `clean()` cases run on a small element tree; `web/e2e/sanitize.e2e.ts` covers
  the browser's parser: it opens a stubbed `README.md` in the WebKit docs pane with mXSS and namespace payloads
  (`noscript` title, `svg` and `math` `style`, nested `template`, mixed case, entity, space and tab `javascript:`
  hrefs, `srcset`, `formaction`) and checks the pane holds no handler, running element, `srcset`, `formaction` or
  non-web URL, that no dialog opened and that the CSP logged nothing. No payload got through. `renderDoc` appends the
  cleaned nodes without reserialising them.
- Chat diagrams: `DiagramSvg` (`web/src/chat/transcript/diagram/Diagram.tsx:32`) puts mermaid's svg into
  `dangerouslySetInnerHTML` without `clean()`, so `securityLevel: 'strict'` (`renderDiagram.ts:25`) is the only guard.
  The second case in `web/e2e/sanitize.e2e.ts` (1e19e0ac7) renders chat c6 in WebKit with an `init` directive asking
  for `loose`, `click` lines with `javascript:` and `call`, `<img onerror>` and `javascript:` links in node and edge
  labels, a `classDef` with `url(javascript:...)`, a `style` with `javascript:` and a sequence `link`, then checks the
  svg holds no handler, `javascript:` value or running element and that clicking the nodes opens no dialog. Nothing
  got through; with `loose` set locally the case fails on two `javascript:` links and an `onclick`. Mermaid's grammar
  refuses `url(...)` in a `style` line, so only `classDef` carries it.
- Static files: `serveWeb` joins the URL's pathname, which the URL parser has already normalised, so `..` and
  `%2e%2e` cannot leave `web/dist` (checked: both become `/etc/passwd`, which is then looked up under `web/dist`).
- Path inputs: hub `GET /backups/file` requires the anchored `BACKUP_NAME` pattern; `savePaste` keeps only a
  sanitised basename; `createFolder` takes a name matching `^[A-Za-z0-9][\w.-]*$` under a known root; sketch rename and
  delete go through `sketchRename`; `/api/link-title` refuses localhost and private addresses on every redirect hop.
- Command routes: `POST /api/open` opens only `http(s)` URLs, passed as an argument (no shell); `POST /api/jobs/start`
  checks the account, provider and that the repo is a workspace repo.
- Secrets at rest and in logs: `openrouter.json` is written with mode 0600, `~/.agentview` and `~/.agentview/logs`
  are 0700, `settings.json` holds no key, token, secret or password field, and a scan of `~/.agentview/logs/*` and
  `~/.agentview/*.json` for Anthropic, OpenRouter, Slack, GitHub and Bearer token patterns found 0 matches. The
  server's request error handler logs only the error message.
