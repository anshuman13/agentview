package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.meetings.meetingGroupTitle
import no.pradhan.agentview.nativeapp.codex.tasks.Day
import no.pradhan.agentview.nativeapp.codex.tasks.Split
import no.pradhan.agentview.nativeapp.codex.tasks.Suggestion
import no.pradhan.agentview.nativeapp.codex.tasks.WEEKDAYS
import no.pradhan.agentview.nativeapp.codex.tasks.channelOf
import no.pradhan.agentview.nativeapp.codex.tasks.linksIn
import no.pradhan.agentview.nativeapp.codex.tasks.suggestionsOf
import java.time.Instant

// What the task editor sheet (EditorSheet in CodexSheets.kt) and the Tasks page (TasksPage in CodexPages.kt) work out
// without drawing anything.

internal fun dueLabel(at: Long?, now: Long): String {
    if (at == null) return "No due"
    val time = if (hourOf(at) != 0 || minuteOf(at) != 0) " ${clock(at)}" else ""
    return when (daysFrom(at, now)) { 0L -> "Today$time"
        1L -> "Tomorrow$time"
        else -> dayHeading(at, now) + time }
}

fun isLate(row: Row, now: Long) = (row.at ?: Long.MAX_VALUE) < now && row.status == "open"

fun editorPatch(row: Row, title: String, text: String): Map<String, Any?> = buildMap {
    if (title.trim().isNotEmpty() && title.trim() != (row.title ?: "")) put("title", title.trim())
    if (text != (row.text ?: "")) put("text", text.trim().ifEmpty { null })
}

// The task sheet from top to bottom: what you act on first, Related last.
enum class TaskPart { Text, Closed, Checklist, Reply, Due, Buttons, Snooze, Repeat, Subtask, Links, Related }

fun taskParts(row: Row, text: String, readOnly: Boolean): List<TaskPart> = TaskPart.entries.filter {
    when (it) {
        TaskPart.Closed -> closedMeta(row) != null
        TaskPart.Checklist -> checkItems(text).isNotEmpty()
        TaskPart.Reply -> replyDrafts(row).isNotEmpty()
        TaskPart.Repeat -> row.status == "open"
        TaskPart.Subtask -> !readOnly && (row.status == "open" || row.status == "done")
        TaskPart.Links -> linksIn(text).isNotEmpty()
        else -> true
    }
}

// The replies to pick from on a Slack ask that is still open.
fun replyDrafts(row: Row): List<Suggestion> =
    if (row.source == "slack" && (row.status == "open" || row.status == "suggested")) {
        suggestionsOf(row.draft, row.str("solutions"))
    } else {
        emptyList()
    }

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

fun tasksAllClear(
    s: Split,
    days: List<Day>,
    review: List<Row>
) = s.overdue.isEmpty() && days.all { it.rows.isEmpty() } && review.isEmpty()

fun taskMeeting(
    r: Row,
    meetings: List<Row>,
    withDeleted: Boolean = false
): Row? = r.meetingId?.takeIf {
    it.isNotEmpty()
}?.let { id -> meetings.firstOrNull { (withDeleted || !it.deleted) && it.profile == r.profile && it.id == id } }

// Header over a review group: the meeting, "You said" for your own promise, otherwise the channel.
fun reviewHeader(first: Row, meeting: Row?) = when {
    !first.meetingId.isNullOrEmpty() -> "Is this yours? · ${meetingGroupTitle(meeting?.title, first.people)}"
    isSaid(first) -> "You said · ${channelOf(first).label}"
    else -> "Is this yours? · ${channelOf(first).label}"
}
