package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.dayStart

// The Codex status line under the Home title: new tasks, running chats, then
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

// Scan names in display order.
private val SCAN_NAME = linkedMapOf(
    "jobs:work" to "Routines",
    "jobs:personal" to "Routines",
    "slack" to "Slack",
    "gmail" to "Gmail",
    "donecheck" to "Done check",
    "donecheck:work" to "Done check (work)",
    "donecheck:personal" to "Done check (personal)",
    "calendar" to "Calendar",
    "calendar:work" to "Calendar (work)",
    "calendar:personal" to "Calendar (personal)",
)

fun scanOrder(scan: String) = SCAN_NAME.keys.indexOf(scan).let { if (it < 0) SCAN_NAME.size else it }

// The scans that need you first, then in display order.
fun shownScans(scans: List<SyncScan>) = scans.sortedWith(compareBy({ !it.bad }, { scanOrder(it.scan) }))

private fun scanWhen(t: Long, now: Long) = if (dayStart(t) == dayStart(now)) clock(t) else dayLabel(t)

// The scans held at a usage limit, the reason and until when; "" when none is held now.
fun pausedText(paused: List<SyncPaused>, now: Long): String {
    val on = paused.filter { it.until > now }
    if (on.isEmpty()) return ""
    val names = on.map { SCAN_NAME[it.scan] ?: it.scan }.distinct()
    val scans = if (names.size > 1) names.dropLast(1).joinToString(", ") + " and " + names.last() else names[0]
    val reason = on[0].reason.ifEmpty { "usage limit" }
    return "${scans.replaceFirstChar { it.uppercase() }} scans paused: $reason until ${clock(on.maxOf { it.until })}"
}

// One scan's health line and whether it is bad.
fun scanText(h: SyncScan, now: Long): Pair<String, Boolean> {
    val name = SCAN_NAME[h.scan] ?: h.scan
    val failed = h.failed ?: 0
    val stalled = h.stalled ?: 0
    return when {
        h.missing -> "$name not set up" to false
        h.error != null && failed >= (h.ok ?: 0) -> "$name ${scanWhen(failed, now)} failed: ${h.error}" to true
        stalled > (h.ok ?: 0) -> "$name stalled since ${scanWhen(stalled, now)}" to true
        h.ok == null -> "$name not run yet" to false
        else -> "$name ${scanWhen(h.ok, now)}" to false
    }
}
