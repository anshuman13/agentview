---
name: drift
description: Weekly docs drift report for AgentView. Compares each doc under docs/ with the code, writes a dated report and turns findings into Codex tasks. Use for "/drift", "drift report" or the weekly docs check.
---

Follow the steps in `docs/drift.md`. Run the checkers with Workflow `{scriptPath: '<repo>/.claude/workflows/drift.js'}`
(or `args: ['docs/features.md']` for some docs); a doc with `findings: null` failed.
