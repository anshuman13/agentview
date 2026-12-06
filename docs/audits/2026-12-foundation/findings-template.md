# <Area> findings

Every area file in this folder follows this shape. Copy it to `<area>.md` and replace the placeholders.

Scope: one paragraph on what was read or measured, and what was left out.

Machine (measurement areas only): model, chip, memory, macOS version, Bun version.

## Measurements

Measurement areas (performance, Android, tests, dependencies) only. Every number comes from the audit sandbox
(`scripts/audit/sandbox.sh`, seeded by `scripts/audit/seed-chats.ts`), the e2e stub or the emulator in read-only mode.

| What | Number | Command | Notes |
| --- | --- | --- | --- |
| Server cold start | 0.0 s | `...` | median of 5 |

## Findings

### <AREA>-01: one line saying what goes wrong

- Status: `confirmed` (code path read end to end, or measured) or `suspicion`. Say which kind of proof.
- Harm: `data loss`, `crash`, `wrong result`, `slow` or `cosmetic`. Security findings take the harm an attacker on
  the network can cause; running commands or reading chats counts as `data loss`.
- Frozen: `yes` when the file is under a path in `scripts/audit/frozen.txt`; such findings go only into the theme
  specs.
- Where: `path/to/file.ts:123`
- Reproduce: the steps, the test or the measurement command and its output.
- Fix: one or two sentences.
- Fixed: `<sha>` once fixed, with the test that failed first.

## Rules for every finding

- Ids run `<AREA>-01`, `<AREA>-02` and are never reused.
- No secret values, work names, channels, addresses or private data. A secret found in a file is named by its key and
  path only.
