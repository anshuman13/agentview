package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.meetings.meetingGroupTitle
import no.pradhan.agentview.nativeapp.codex.overview.minutesText
import no.pradhan.agentview.nativeapp.codex.sheets.remindLabel
import no.pradhan.agentview.nativeapp.codex.tasks.Day
import no.pradhan.agentview.nativeapp.codex.tasks.Split
import no.pradhan.agentview.nativeapp.codex.tasks.WEEKDAYS
import no.pradhan.agentview.nativeapp.codex.tasks.channelOf
import no.pradhan.agentview.nativeapp.codex.tasks.tagList
import java.time.Instant

// What the task editor sheet (EditorSheet in CodexSheets.kt) and the Tasks page (TasksPage in CodexPages.kt) work out
// without drawing anything.

const val PRIORITY_HIGH = 3
internal val PRIORITIES = listOf(0 to "None", 1 to "Low", 2 to "Medium", PRIORITY_HIGH to "High")

internal fun dueLabel(at: Long?, now: Long): String {
    if (at == null) return "No due"
    val time = if (hourOf(at) != 0 || minuteOf(at) != 0) " ${clock(at)}" else ""
    return when (daysFrom(at, now)) { 0L -> "Today$time"
        1L -> "Tomorrow$time"
        else -> dayHeading(at, now) + time }
}

// The Due chip: the due day, plus the reminder when the task has a date.
fun dueChipLabel(
    row: Row,
    now: Long
) = dueLabel(row.at, now) + (if (row.at != null && row.remind != null) " · ${remindLabel(row.remind)}" else "")

fun isLate(row: Row, now: Long) = (row.at ?: Long.MAX_VALUE) < now && row.status == "open"

// The title and notes the sheet saves on close: only what changed; a blank title keeps the old one, emptied notes
// clear.
fun editorPatch(row: Row, title: String, text: String): Map<String, Any?> = buildMap {
    if (title.trim().isNotEmpty() && title.trim() != (row.title ?: "")) put("title", title.trim())
    if (text != (row.text ?: "")) put("text", text.trim().ifEmpty { null })
}

// The Repeat chips: weekly and monthly name the due day when there is one.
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

fun withEstimateText(title: String, minutes: Long) = "${title.trim()} ~${minutesText(minutes)}"

// A typed tag lowercased without its # and anything but letters, digits, _ and -.
fun cleanTag(typed: String) = typed.trim().trimStart('#').lowercase().replace(Regex("[^\\p{L}\\d_-]"), "")

fun addTagPatch(tags: String?, typed: String): Map<String, Any?>? =
    cleanTag(typed).takeIf {
        it.isNotEmpty()
    }?.let { t -> mapOf("tags" to (tagList(tags) + t).distinct().joinToString(" ")) }

fun removeTagPatch(tags: String?, tag: String): Map<String, Any?> = mapOf(
    "tags" to tagList(tags).filter {
        it != tag
    }.joinToString(" ").ifEmpty { null }
)

// The Goal menu: the linked goal stays listed first even when it is no longer a current goal.
fun goalChoices(
    linked: Row?,
    goals: List<Row>
) = if (linked != null && linked !in goals) listOf(linked) + goals else goals

fun otherProfile(profile: String) = if (profile == WORK) PERSONAL else WORK

fun canMarkNotDone(row: Row) =
    row.status != "done" && row.status != "dismissed" && maybeDone(row.tags, row.text) != null

fun tidyInput(title: String, text: String) = listOf(title, text).filter { it.isNotBlank() }.joinToString("\n")

// Tasks page: rows to review (queued replies left out), split at a day old.
class ReviewSplit(val all: List<Row>, val fresh: List<Row>, val older: List<Row>)

fun reviewSplit(review: List<Row>, now: Long): ReviewSplit {
    val all = review.filter { !queued(it) }
    val (fresh, older) = all.partition { now - it.statusTime < DAY_MS }
    return ReviewSplit(all, fresh, older)
}

// Tapping a row in select mode adds it to the picked keys or takes it out.
fun togglePick(
    picked: Set<String>?,
    key: String
): Set<String> = (picked ?: emptySet()).let { if (key in it) it - key else it + key }

// The pickable rows whose keys are picked, in list order; none outside select mode.
fun chosenRows(
    pickable: List<Row>,
    picked: Set<String>?
): List<Row> = if (picked == null) emptyList() else pickable.filter { it.key in picked }

// "All clear" shows when the list view has nothing overdue, planned or to review.
fun tasksAllClear(
    s: Split,
    days: List<Day>,
    review: List<Row>
) = s.overdue.isEmpty() && days.all { it.rows.isEmpty() } && review.isEmpty()

// The meeting a task came from, matched by profile and meeting id; withDeleted also finds a deleted one.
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
