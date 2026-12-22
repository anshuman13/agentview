package no.pradhan.agentview.nativeapp.sessions

import no.pradhan.agentview.nativeapp.ui.RowState

// The facts of a chat's and a build's row.
// shared/fixtures/session-row.json holds the cases.

fun buildState(state: String): RowState = when (state) {
    "needs", "approval" -> RowState.Needs
    "done" -> RowState.Done
    "stopped" -> RowState.Failed
    else -> RowState.Running
}

fun buildFact(state: String, done: Int, total: Int): String =
    if (buildState(state) == RowState.Running && total > 0) "$done of $total" else ""

fun ChatState.row() = RowState.valueOf(name)

// The short age at the end of a Sessions row: "now", "49m", "3h", "2d", "5w", "1y".
fun rowAge(t: Long, now: Long): String {
    val m = maxOf(0L, (now - t) / MINUTE_MS)
    val d = m / MINUTES_PER_DAY
    return when {
        m < 1 -> "now"
        m < MINUTES_PER_HOUR -> "${m}m"
        m < MINUTES_PER_DAY -> "${m / MINUTES_PER_HOUR}h"
        d < DAYS_PER_WEEK -> "${d}d"
        d < DAYS_PER_YEAR -> "${d / DAYS_PER_WEEK}w"
        else -> "${d / DAYS_PER_YEAR}y"
    }
}

private const val DAYS_PER_WEEK = 7
private const val DAYS_PER_YEAR = 365
