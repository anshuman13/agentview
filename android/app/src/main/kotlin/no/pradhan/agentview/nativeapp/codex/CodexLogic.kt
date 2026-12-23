package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.tasks.Suggestion
import no.pradhan.agentview.nativeapp.codex.tasks.WEEKDAYS
import no.pradhan.agentview.nativeapp.codex.tasks.suggestionsOf
import java.time.Instant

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

fun repeatChoices(at: Long?): List<Pair<String, String>> {
    val z = at?.let { Instant.ofEpochMilli(it).atZone(codexZone) }
    return listOf(
        "never" to "Never",
        "daily" to "Daily",
        "weekdays" to "Weekdays",
        "weekly" to "Weekly" + (
            z?.let {
                " on ${WEEKDAYS[it.dayOfWeek.value % DAYS_PER_WEEK].replaceFirstChar { c -> c.uppercase() }}"
            } ?: ""
            ),
        "monthly" to "Monthly" + (z?.let { " on the ${it.dayOfMonth}" } ?: ""),
    )
}

fun otherProfile(profile: String) = if (profile == WORK) PERSONAL else WORK

fun canMarkNotDone(row: Row) =
    row.status != "done" && row.status != "dismissed" && maybeDone(row.tags, row.text) != null

fun tidyInput(title: String, text: String) = listOf(title, text).filter { it.isNotBlank() }.joinToString("\n")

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
