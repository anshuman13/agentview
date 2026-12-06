package no.pradhan.agentview.nativeapp.sessions

import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.ui.RowState

// shared/chat/sessionRow.ts: a Sessions row is a state icon, a title and one muted fact.
// shared/fixtures/session-row.json holds the cases.

fun buildState(state: String): RowState = when (state) {
    "needs", "approval" -> RowState.Needs
    "done" -> RowState.Done
    "stopped" -> RowState.Failed
    else -> RowState.Running
}

// The one icon on a chat folding its builds (oldest first): Needs you or Running when any build is, else the newest.
fun foldedState(states: List<String>): RowState? {
    val all = states.map(::buildState)
    return when {
        RowState.Needs in all -> RowState.Needs
        RowState.Running in all -> RowState.Running
        else -> all.lastOrNull()
    }
}

// A running build's "3 of 18"; nothing for a build that is not running.
fun buildFact(state: String, done: Int, total: Int): String =
    if (buildState(state) == RowState.Running && total > 0) "$done of $total" else ""

const val IDLE_GROUP_MS = 2L * 24 * 60 * 60 * 1000

// A project group starts collapsed when it has no open chat and no chat in the last 2 days.
fun groupIdle(open: Int, last: Long, now: Long) = open == 0 && now - last > IDLE_GROUP_MS

fun ChatState.row() = RowState.valueOf(name)

// The short age at the end of a Sessions row: "now", "49m", "3h", "2d", "5w", "1y" (shared/fixtures/row-age.json).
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

// The Resume row on the Sessions tab: the chat touched last, open or saved.
data class ResumeChat(val title: String, val cwd: String, val at: Long, val liveId: String?, val sessionId: String?)

fun resumeChat(live: List<LiveChat>, saved: List<SavedSession>): ResumeChat? {
    val l = live.maxByOrNull { it.lastActive }
    val s = saved.maxByOrNull { it.lastModified }
    return when {
        l != null && l.lastActive >= (s?.lastModified ?: 0) ->
            ResumeChat(l.title, l.cwd, l.lastActive, l.id, l.sessionId)
        s != null -> ResumeChat(s.title, s.cwd, s.lastModified, null, s.sessionId)
        else -> null
    }
}
