package no.pradhan.agentview.nativeapp.chat.allwork

import no.pradhan.agentview.nativeapp.net.WorkRow

// All work of a chat: its order, its search and its times. The desktop's `chat/work/rules.rs` runs the same cases
// (shared/fixtures/all-work.json).
enum class WorkGroup(val head: String) { Needs("Needs you"), Working("Working"), Failed("Failed"), Done("Done") }

val WorkRow.group
    get() = when (state) {
        "needs" -> WorkGroup.Needs
        "running" -> WorkGroup.Working
        "failed" -> WorkGroup.Failed
        else -> WorkGroup.Done
    }

val WorkRow.live get() = group == WorkGroup.Needs || group == WorkGroup.Working

// What still goes on stands in the order it started, the rest newest first.
fun ordered(rows: List<WorkRow>): List<WorkRow> =
    rows.sortedWith(compareBy({ it.group }, { if (it.live) it.startedAt else -(it.endedAt ?: it.startedAt) }))

fun picked(rows: List<WorkRow>, query: String = "", failed: Boolean = false): List<WorkRow> {
    val words = query.trim()
    return ordered(rows.filter { (!failed || it.state == "failed") && it.title.contains(words, ignoreCase = true) })
}

fun rowTime(r: WorkRow, now: Long): String = when {
    r.live -> passed(now - r.startedAt, seconds = false)
    r.endedAt == null -> ""
    else -> passed(r.endedAt - r.startedAt, seconds = true)
}

// Under the title of a row's page.
fun rowSays(r: WorkRow, now: Long): String {
    val time = rowTime(r, now)
    val (word, link) = when (r.state) {
        "needs" -> return WorkGroup.Needs.head
        "running" -> "Working" to "for"
        "failed" -> "Failed" to "after"
        "stopped" -> "Stopped" to "after"
        else -> "Done" to "in"
    }
    return if (time.isEmpty()) word else "$word $link $time"
}

// The most pieces that are named. One more than these is named too.
private const val NAMED = 5

// What Stop all asks, with the pieces that would stop.
fun stopText(titles: List<String>): String {
    val more = titles.size - NAMED
    val names = if (more > 1) titles.take(NAMED) + "$more more" else titles
    return "${names.dropLast(1).joinToString()} and ${names.last()} stop. What is done so far stays."
}

// "40s", "2m", "1h 29m"; with seconds also "1m 29s".
private fun passed(ms: Long, seconds: Boolean): String {
    val s = (maxOf(ms, 0) + HALF_SECOND_MS) / SECOND_MS
    val rest = s % MINUTE_S
    return when {
        s < MINUTE_S -> "${s}s"
        s >= HOUR_S -> "${s / HOUR_S}h ${s % HOUR_S / MINUTE_S}m"
        seconds && rest > 0 -> "${s / MINUTE_S}m ${rest}s"
        else -> "${s / MINUTE_S}m"
    }
}

private const val HALF_SECOND_MS = 500L
private const val SECOND_MS = 1000L
private const val MINUTE_S = 60
private const val HOUR_S = 3600
