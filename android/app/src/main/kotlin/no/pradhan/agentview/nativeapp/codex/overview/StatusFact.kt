package no.pradhan.agentview.nativeapp.codex.overview

// The Codex status line under the Home title (web shared/workspace/statusLine.ts): new tasks, running chats, then
// the sync fact (the error, else the paused reason, else the sync time), skipping zeros and empty facts.
data class StatusFact(val kind: String, val text: String)

private fun count(n: Int, one: String, many: String) = "$n ${if (n == 1) one else many}"

fun statusFacts(newTasks: Int, running: Int, synced: String, paused: String, error: String): List<StatusFact> {
    val sync = when {
        error.isNotEmpty() -> "Sync failed: $error"
        paused.isNotEmpty() -> paused
        synced.isNotEmpty() -> "Synced $synced"
        else -> ""
    }
    return listOfNotNull(
        if (newTasks > 0) StatusFact("tasks", count(newTasks, "new task", "new tasks")) else null,
        if (running > 0) StatusFact("chats", count(running, "chat running", "chats running")) else null,
        if (sync.isNotEmpty()) StatusFact("sync", sync) else null
    )
}
