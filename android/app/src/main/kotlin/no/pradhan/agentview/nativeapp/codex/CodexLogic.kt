package no.pradhan.agentview.nativeapp.codex

import java.time.Instant

// What the task editor sheet (EditorSheet in CodexSheets.kt) works out without drawing anything.

internal val PRIORITIES = listOf(0 to "None", 1 to "Low", 2 to "Medium", 3 to "High")

internal fun dueLabel(at: Long?, now: Long): String {
    if (at == null) return "No due"
    val time = if (hourOf(at) != 0 || minuteOf(at) != 0) " ${clock(at)}" else ""
    return when (daysFrom(at, now)) { 0L -> "Today$time"; 1L -> "Tomorrow$time"; else -> dayHeading(at, now) + time }
}

// The Due chip: the due day, plus the reminder when the task has a date.
fun dueChipLabel(row: Row, now: Long) = dueLabel(row.at, now) + (if (row.at != null && row.remind != null) " · ${remindLabel(row.remind)}" else "")

fun isLate(row: Row, now: Long) = (row.at ?: Long.MAX_VALUE) < now && row.status == "open"

// The title and notes the sheet saves on close: only what changed; a blank title keeps the old one, emptied notes clear.
fun editorPatch(row: Row, title: String, text: String): Map<String, Any?> = buildMap {
    if (title.trim().isNotEmpty() && title.trim() != (row.title ?: "")) put("title", title.trim())
    if (text != (row.text ?: "")) put("text", text.trim().ifEmpty { null })
}

// The Repeat chips: weekly and monthly name the due day when there is one.
fun repeatChoices(at: Long?): List<Pair<String, String>> {
    val z = at?.let { Instant.ofEpochMilli(it).atZone(codexZone) }
    return listOf(
        "never" to "Never", "daily" to "Daily", "weekdays" to "Weekdays",
        "weekly" to "Weekly" + (z?.let { " on ${WEEKDAYS[it.dayOfWeek.value % 7].replaceFirstChar { c -> c.uppercase() }}" } ?: ""),
        "monthly" to "Monthly" + (z?.let { " on the ${it.dayOfMonth}" } ?: ""),
    )
}

fun withEstimateText(title: String, minutes: Long) = "${title.trim()} ~${minutesText(minutes)}"

// A typed tag lowercased without its # and anything but letters, digits, _ and -.
fun cleanTag(typed: String) = typed.trim().trimStart('#').lowercase().replace(Regex("[^\\p{L}\\d_-]"), "")

fun addTagPatch(tags: String?, typed: String): Map<String, Any?>? =
    cleanTag(typed).takeIf { it.isNotEmpty() }?.let { t -> mapOf("tags" to (tagList(tags) + t).distinct().joinToString(" ")) }

fun removeTagPatch(tags: String?, tag: String): Map<String, Any?> = mapOf("tags" to tagList(tags).filter { it != tag }.joinToString(" ").ifEmpty { null })

// The Goal menu: the linked goal stays listed first even when it is no longer a current goal.
fun goalChoices(linked: Row?, goals: List<Row>) = if (linked != null && linked !in goals) listOf(linked) + goals else goals

fun otherProfile(profile: String) = if (profile == WORK) PERSONAL else WORK

fun canMarkNotDone(row: Row) = row.status != "done" && row.status != "dismissed" && maybeDone(row.tags, row.text) != null

fun tidyInput(title: String, text: String) = listOf(title, text).filter { it.isNotBlank() }.joinToString("\n")
