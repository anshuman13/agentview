package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.tasks.Suggestion
import no.pradhan.agentview.nativeapp.codex.tasks.ordinal
import no.pradhan.agentview.nativeapp.codex.tasks.suggestionsOf

// What a task's page (sheets/TaskPage.kt) and the Tasks page (tasks/TasksPage.kt) work out without drawing anything.

internal fun dueLabel(at: Long?, now: Long): String {
    if (at == null) return "Not set"
    val time = if (hourOf(at) != 0 || minuteOf(at) != 0) " ${clock(at)}" else ""
    return when (daysFrom(at, now)) { 0L -> "Today$time"
        1L -> "Tomorrow$time"
        else -> dayHeading(at, now) + time }
}

internal const val GMAIL = "gmail"

// An open Slack ask, or a mail that can be answered in its own thread.
fun canReply(row: Row) = (row.status == "open" || row.status == "suggested") &&
    (row.source == "slack" || (row.source == GMAIL && row.id.startsWith("$GMAIL:")))

// The replies to pick from on an ask that can be answered here.
fun replyDrafts(row: Row): List<Suggestion> =
    if (canReply(row)) suggestionsOf(row.draft, row.str("solutions")) else emptyList()

// How often a task can repeat, with the words for it. It goes by the day it is due, or by today without one.
fun repeatChoices(at: Long?, now: Long): List<Pair<String, String>> = listOf(
    "daily" to "Every day",
    "weekdays" to "Every weekday",
    "weekly" to "Every ${dayIn(at ?: now, now, "EEEE")}",
    "monthly" to "Every month on the ${ordinal(dayOfMonth(at ?: now))}"
)

fun otherProfile(profile: String) = if (profile == WORK) PERSONAL else WORK

fun canMarkNotDone(row: Row) =
    row.status != "done" && row.status != "dismissed" && maybeDone(row.tags, row.text) != null

fun togglePick(
    picked: Set<String>?,
    key: String
): Set<String> = (picked ?: emptySet()).let { if (key in it) it - key else it + key }

fun chosenRows(
    pickable: List<Row>,
    picked: Set<String>?
): List<Row> = if (picked == null) emptyList() else pickable.filter { it.key in picked }

fun taskMeeting(
    r: Row,
    meetings: List<Row>,
    withDeleted: Boolean = false
): Row? = r.meetingId?.takeIf {
    it.isNotEmpty()
}?.let { id -> meetings.firstOrNull { (withDeleted || !it.deleted) && it.profile == r.profile && it.id == id } }
