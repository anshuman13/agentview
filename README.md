# AgentView

A workspace for AI coding agents: chats run on Claude Code, Codex or a model through OpenRouter, behind one UI.
A native Mac app (GPUI, Rust) on the desktop and a native Android app on the phone, both on one local server.

## Run

```bash
brew install oven-sh/bun/bun
bun install
scripts/start.sh
```

`scripts/start.sh` builds and opens `dist/bar.noindex/AgentView.app` (kept out of Spotlight), a menu bar app that runs the server on :7777, restarts it when it
exits and keeps the Mac awake. Its menu has Open AgentView (the desktop app, or a
line saying it is not installed; notification clicks go the same way and open their chat), Restart server,
Show logs (`~/.agentview/logs`) and Open at login. Quitting it stops AgentView. It uses the Claude Code and Codex CLIs you have
installed and their logins.

| Command | |
| --- | --- |
| `bun run dev` | The server, restarted when its code changes |
| `bun run app` | Build and open a dev build of the desktop app (`desktop/`) |
| `bun run native [-- <adb serial>]` | Test and build the native Android app (`android/`), and install it on that device |
| `bun run check` | Format, lint, type checks and all unit tests |
| `bun run test` | Unit tests only (server, shared and scripts) |
| `bun run bump [minor\|major]` | Print the version both apps show, or raise it; the last number rises with every commit |
| `bun run check:rust` | Format, clippy, tests and licence check of the desktop app |
| `cd assistant && bun test` | Hub tests (bun test) |

Both test runs load `test-setup.ts`, which points the agent config, usage limit and findings folders at a temp dir.

`PROJECT_DIR=/path` sets the folder for the very first chat (default: the repo root); after that AgentView reopens the last chat you viewed.
Restarting the server keeps running chats alive; see [architecture](docs/architecture.md).

## What it does

- Chats in any repo under `~/workspace` and `~/workspace_personal`, running in the background, with a timeline of
  replies, changed files, commands, commits and subagents
- Steering while the agent works, editable next steps, permission and question cards, rewind and fork
- Editor with diffs, Source Control, GitHub pull requests with review findings, a terminal, and your Chrome
- Deploy and MCP server pages
- The hub: Home, Tasks, Meetings, Library, Board and Routines, synced with an assistant hub that scans Slack, Gmail, the calendar
  and meeting transcripts ([details](docs/features/hub.md#codex)):
  - Home with what needs you and the Today list
  - Person pages with their Slack DM summary, open asks, your promises and unanswered mail
  - Related wiki claims, meetings and Slack tasks shown while you write
  - Urgent pushes held during a meeting and sent as one when it ends
- Team and effort settings
- Notifications on the Mac and the phone; works from a phone and across Macs over NetBird

## Docs

- [Features](docs/features.md): an index of one file per area (layout, editor, hub, chats, models, workspace, runs, tools, keyboard)
- [Integrations](docs/integrations.md): Chrome and MCP servers
- [Phone and other Macs](docs/macs.md), including the [native Android app](docs/macs.md#native-android-app)
- [Assistant plan](docs/assistant.md) and [Codex wiki and meetings](docs/codex-wiki.md)
- [Architecture](docs/architecture.md), including [providers](docs/architecture.md#providers), and [decisions](docs/decisions.md)
- [Design system](docs/design-system.md) and its [design docs](docs/design/) (principles, layout, patterns, voice)
- [Drift check](docs/drift.md)
