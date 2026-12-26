<div align="center">
  <img src="docs/assets/readme-icon.png" alt="Mekk icon" width="76">

  <h1>Mekk</h1>

  <p>One workspace for AI coding agents, on the Mac and the phone.</p>

  <p><sub>Claude Code · Codex · OpenRouter models · Native Mac app in Rust · Native Android app in Kotlin · MIT</sub></p>
</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-build-dark.webp"><img src="docs/assets/readme-build-light.webp" alt="A build in the desktop app: the chat on the left, its tasks and helper agents on the right" width="100%"></picture>

| Follow a build | Line up messages | Answer the agent |
| :---: | :---: | :---: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-phone-build_tasks-dark.webp"><img src="docs/assets/readme-phone-build_tasks-light.webp" alt="The tasks of a build on the phone" width="260"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-phone-waiting_two-dark.webp"><img src="docs/assets/readme-phone-waiting_two-light.webp" alt="Messages waiting for the agent on the phone" width="260"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-phone-request-dark.webp"><img src="docs/assets/readme-phone-request-light.webp" alt="A permission request on the phone" width="260"></picture> |

## What is it?

Mekk runs coding agents on your own Mac, behind one interface. The desktop app and the phone app show the same chats, so
you can start work at your desk and answer the agent from anywhere. Mordin, the assistant beside it, keeps your tasks, meetings and notes.

## Features

### Chats
- **Any agent.** Claude Code, Codex or a model through OpenRouter, in any repo under your workspace folders.
- **Nothing is lost.** Messages you send while the agent works wait their turn, and survive Stop, a failure, a usage limit and a restart.
- **What needs you.** One list of questions, permissions and finished chats. Seen on one device is seen on all.
- **Read before you allow.** Open a whole command, change or plan first, or put the request off until later.
- **Go back.** Search and restore old chats, return to before any message, or go on from a reply in a new chat.
- **Memory.** Rules you state in a chat are saved with Undo, shown on their own page and given to every new chat.

### Builds
- **From request to commits.** `/build` writes a plan, waits for your yes, then gives each task an agent of its own.
- **One feature at a time.** Each feature has a page with its tasks and questions, is reviewed once by a fresh agent, and can be paused.
- **Design first.** A build with new screens can draw them, take your notes on them, and compare the result with what you approved.
- **Helpers side by side.** Independent tasks run in their own worktrees, and each agent reads only its part of the spec.
- **Made for the night.** A build retries after a lost connection, asks its questions before you sleep, can look for more work until your stop time, and ends with a check, a review and a recap.

### Workspace
- **Code.** An editor with diffs, Source Control, a terminal and GitHub pull requests with review findings.
- **Your tools.** Your own Chrome, MCP servers, deploys, usage, sketches, finance and travel.

### Mordin
- **Your day.** Home, Tasks, Meetings, Library, Board, Projects and Routines, filled from Slack, Gmail, the calendar and meeting transcripts.
- **In context.** Person pages, and related notes and meetings while you write.
- **Quiet.** Urgent pushes wait during a meeting and arrive as one when it ends.

## Getting started

You need a Mac with [Bun](https://bun.sh), and Claude Code or Codex installed. The desktop app also needs Rust.

1. Install the packages and start the server. This opens a menu bar app that keeps it running on port 7777.

   ```bash
   brew install oven-sh/bun/bun
   bun install
   scripts/start.sh
   ```

2. Install the desktop app.

   ```bash
   desktop/install.sh
   ```

3. Sign in to Claude or Codex in **Settings**, if you have not already. Home lists what setup still needs.
4. For the phone, connect it with adb and run `bun run native`. Later updates install from the app. See [phone and other Macs](docs/macs.md).

## Good to know

- **Your own logins.** Mekk uses the Claude Code and Codex CLIs you have installed, with their accounts and limits.
- **It keeps the Mac awake** while the menu bar app runs. Quitting that app stops Mekk.
- **Away from home** the phone reaches the Mac over [NetBird](https://netbird.io). There is no hosted version.
- **Restarts are safe.** Running chats go on when the server restarts.
- **Files.** Settings and logs are in `~/.mekk`. `PROJECT_DIR=/path` sets the folder of the very first chat.

## Development

| Command | |
| --- | --- |
| `bun run dev` | The server, restarted when its code changes |
| `bun run app` | Build and open a dev build of the desktop app |
| `bun run native [-- <adb serial>]` | Test, build and install the Android app |
| `bun run verify` | Only the checks the changed files need, in every app |
| `bun run check` | Format, lint, type checks and all TypeScript tests |
| `bun run check:rust` | Format, clippy, tests and licence check of the desktop app |
| `android/check.sh` | Lint and unit tests of the Android app |
| `bun scripts/shots.ts <screen>` | Pictures of the desktop app in light and dark |
| `bun run bump [minor\|major]` | Print the version both apps show, or raise it |

Rules for working in this repo, for people and agents, are in [AGENTS.md](AGENTS.md).

## Docs

- [Features](docs/features.md): an index of one file per area (layout, editor, Mordin, chats, models, workspace, runs, tools, keyboard)
- [Integrations](docs/integrations.md): Chrome and MCP servers
- [Phone and other Macs](docs/macs.md), including the [native Android app](docs/macs.md#native-android-app)
- [Assistant plan](docs/assistant.md) and [Mordin wiki and meetings](docs/codex-wiki.md)
- [Architecture](docs/architecture.md), including [providers](docs/architecture.md#providers), and [decisions](docs/decisions.md)
- [Design system](docs/design-system.md) and its [design docs](docs/design/) (principles, layout, patterns, voice)
- [Drift check](docs/drift.md)

## License

[MIT](LICENSE)
