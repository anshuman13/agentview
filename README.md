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
| `bun scripts/shots.ts <screen>` | Pictures of the desktop app in light and dark, from a hidden test copy |
| `cd assistant && bun test` | Hub tests (bun test) |

Both test runs load `test-setup.ts`, which points the agent config, usage limit and findings folders at a temp dir.

`PROJECT_DIR=/path` sets the folder for the very first chat (default: the repo root); after that AgentView reopens the last chat you viewed.
Restarting the server keeps running chats alive; see [architecture](docs/architecture.md).

## What it does

- Chats in any repo under `~/workspace` and `~/workspace_personal`, running in the background. A message shows the moment you
  send it, a finished turn folds to one line above its reply, and a chat opens where you left it
- Messages sent while the agent works wait above the box and survive Stop, a failure, a usage limit and a restart. Permission
  and question cards take a typed reason or answer, a failed turn has Retry, and a chat can be rewound or forked
- One list of what needs you, the same on the desktop, the phone, Home and an empty chat; seen on one is seen on all
- Builds: `/build` writes a spec, then does its tasks one by one, each with only its part of the spec, with helper agents side by
  side. It retries after a lost connection, can be paused at once, and ends with a check, a review and a recap ([runs](docs/features/runs.md))
- Memory: rules you state in a chat are saved at once with Undo, shown on their own page and given to every new chat
- Editor with diffs, Source Control, GitHub pull requests with review findings, a terminal, and your Chrome
- The hub: Home, Tasks, Meetings, Library, Board and Routines, synced with an assistant hub that scans Slack, Gmail, the calendar
  and meeting transcripts ([details](docs/features/hub.md#codex)):
  - Home with what needs you, the Today list and the Slack summary
  - Person pages with their Slack DM summary, open asks, your promises and unanswered mail
  - Related wiki claims, meetings and Slack tasks shown while you write
  - Urgent pushes held during a meeting and sent as one when it ends
- Finance, Travel, Usage, Deploy, MCP server and Sketches pages
- Sign-in to Claude and Codex from the app, with several Claude accounts, and a list of what setup still needs
- Notifications on the Mac and the phone. The phone works over NetBird, also with other Macs, and takes its updates from any of them

Both apps draw their colours from one source, `shared/design/colours.json`.

## Docs

- [Features](docs/features.md): an index of one file per area (layout, editor, hub, chats, models, workspace, runs, tools, keyboard)
- [Integrations](docs/integrations.md): Chrome and MCP servers
- [Phone and other Macs](docs/macs.md), including the [native Android app](docs/macs.md#native-android-app)
- [Assistant plan](docs/assistant.md) and [Codex wiki and meetings](docs/codex-wiki.md)
- [Architecture](docs/architecture.md), including [providers](docs/architecture.md#providers), and [decisions](docs/decisions.md)
- [Design system](docs/design-system.md) and its [design docs](docs/design/) (principles, layout, patterns, voice)
- [Drift check](docs/drift.md)
