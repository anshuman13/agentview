# Deleting a chat for good

Your Delete, Delete all and the hourly clean-up go through one function in the agent host
(`server/src/host/remove/remove.ts`), for Claude, Codex and OpenRouter chats. It takes a chat with its sub-chats, and the builds
and side chats it started when those are archived too. One that is still in use stays, without the link.

## When
- **The clean-up** runs after each auto-archive pass and deletes a chat 7 days after it was archived (`BIN_MS`). It skips one that
  runs, waits for you or is open on a screen, one with unmerged work (`unmerged` on the entry, which then names no day), and the
  chats that were packed into `~/.mekk/transcripts/` before 25 December 2026.
- **Your delete** is at once, and takes packed chats too: `DELETE /api/sessions?id=&purge`, and `DELETE /api/sessions/bin` for all
  archived ones. With unmerged work it deletes nothing and answers 409 with `unmerged`, the chats it is about. `&unmerged=1`
  deletes them with that work. `GET /api/sessions/unmerged` (`id` for one chat) asks without deleting.
  `POST /api/sessions/bin` does the same for several chats: `op` is `restore`, `unmerged` or `delete`, with their `ids`. A chat
  that can't be restored stays archived and does not hold back the others.
- **When a part can't be removed** the chat stays in Archived with the reason (`failed`), the delete answers 409 with it, and the next
  try goes on from there. Once its messages are being deleted it can't be restored.

Unmerged work is a file that is not committed, or a commit that is not on the default branch and in no merged pull request
(`server/src/workspace/chatWork.ts`). When git can't tell, it counts as unmerged.

## What goes
A new store that is keyed by a chat goes in this list and in `removeChat`.

| Where | What |
| --- | --- |
| Worktrees and branches | Those Mekk made for the chat, its helpers, its builds' tasks and its job. Mekk marks its branches with `branch.<name>.mekk` in the repo's git config, so a renamed one is known. Your own branches stay, and so does a worktree another chat works in, which is then that chat's |
| `~/.claude`, `~/.claude-alt`, `~/.claude-alt2` | `projects/*/<id>.jsonl` and `<id>/`, its entry in `sessions-index.json`, `file-history`, `session-env`, `tasks`, `todos`, `debug` |
| `~/.codex` | The thread's files, through Codex's own `thread/delete`. Without Codex on this Mac Mekk deletes the files |
| `~/.mekk/openrouter-private/chats/` | The journal of an OpenRouter chat |
| `~/.mekk/transcripts/` | A packed chat |
| `~/.mekk/pastes/` | The files you attached and the pictures of the page you had open, unless another chat names them |
| `~/.mekk/builds/`, `runs.json`, `task-sessions.json`, `held-notifications.json` | Its builds with the sessions of their tasks, and its runs |
| `~/.mekk/codex-files/` | The files of a Codex chat as they were before each turn |
| `~/.mekk/reviews/` | Its setting to review each turn, and the texts Undo needs |
| `~/.mekk/undone/` | The files from before you undid changes |
| Lists in `~/.mekk/` | `bin`, `restored`, `pins`, `mutes`, `seen`, `turn-ends`, `summaries`, `subchats`, `spawned`, `added-dirs`, `codex-chats`, `chat-providers`, `chat-accounts`, `chat-modes`, `chat-trees`, `later`, `restore` (all `.json`), and `~/.mekk-last.json` |

## What stays
- The project's files, merged commits and pull requests, and specs and designs in its `.mekk/`
- Memories, tasks on the board with their images and sketches, and review findings, which are kept by repo
- Usage numbers (`usage.db`), logs, and Claude Code's own prompt history (`history.jsonl`)
- A draft you typed but did not send, which each app keeps itself
- The daily backup's copies, until they are 8 weeks old
