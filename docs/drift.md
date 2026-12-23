# Docs drift check

A weekly check that each doc under `docs/` still matches the code. Any agent or model can run it: one fresh checker per
doc, then one report and the follow-up fixes. In Claude Code, `/drift` runs it through `.claude/workflows/drift.js`,
which starts one `drift-checker` agent per doc; both Claude files point here.

## Checker brief

Give each checker one file under `docs/` and this brief. It is read-only.

Check the doc's concrete claims against the code: routes, file paths, function and setting names, row layouts, limits,
timings and defaults. Open the code each claim points at. The clients are the desktop app
(`desktop/`) and the phone app (`android/`); a claim that names neither must hold for both.

Report only differences, one finding per claim the code contradicts or no longer has:
- doc: the doc path and the heading the claim sits under
- claim: the doc sentence, shortened
- code: what the code does instead, with file:line
- fix: "doc" when the doc should change, "code" when the code looks like the regression

Skip claims that still hold, wording, style and missing coverage. No findings is a valid answer. Do not edit any file.

## Steps

1. `bun server/build-kit/usage.mjs --chat` from the repo root. A full run is about 9 small-model agent runs; skip it
   when the 5-hour window is over 80%.
2. Run one checker per doc (the list is at the top of `.claude/workflows/drift.js`), or only the docs asked for.
3. Write `.claude/drift/<YYYY-MM-DD>.md` (git-excluded with the rest of `.claude/drift`): one section per doc, one
   bullet per finding (claim, what the code does, fix doc or code). Say which docs failed to check.
4. Findings with fix "doc": fix the doc in one commit, subject "Bring docs in line with the code".
5. Findings with fix "code": one Mordin task each with the `data_write` tool (table items, status suggested, title
   "Docs drift: <short claim>", text the claim, the code reference and the report path), so the user confirms them in
   Needs you. Skip one that an open task already covers (`data_find` on the title words).
6. set_status: done "<N> drift findings, <M> doc fixes, <K> tasks".
