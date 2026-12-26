package no.pradhan.agentview.nativeapp.codex.tasks

import no.pradhan.agentview.nativeapp.codex.DAYS_PER_WEEK
import no.pradhan.agentview.nativeapp.codex.NOON
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.chatSessionOf
import no.pradhan.agentview.nativeapp.codex.dayIn
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.hourOf
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.overview.askPlace
import no.pradhan.agentview.nativeapp.codex.overview.askWho
import no.pradhan.agentview.nativeapp.codex.overview.asked

// Where a task came from and who asked. The desktop has the same in from.rs; both run shared/fixtures/task-from.json.

private val PLACES = mapOf(
    "linear" to "Linear",
    "github" to "GitHub",
    "slack" to "Slack",
    "gmail" to "Mail",
    "mail" to "Mail",
    "calendar" to "Calendar"
)
private const val AFTERNOON_END = 18

// meeting is the title of the meeting it came from.
fun fromLabel(row: Row, meeting: String?): String? = when {
    meeting != null -> meeting
    asked(row) && row.source == "slack" ->
        askPlace(row).takeIf { it.startsWith("#") } ?: "Chat with ${askWho(row)}"
    asked(row) -> "Mail from ${askWho(row)}"
    chatSessionOf(row.sourceUrl) != null -> "Chat"
    else -> safeHref(row.sourceUrl)?.let { PLACES[row.source] ?: linkDomain(it) }
}

// "Ada asked this morning in your chat with them".
fun askedLine(row: Row, now: Long): String? {
    if (!asked(row)) return null
    val at = madeOf(row)?.let { askedWhen(it, now) }
    val place = askPlace(row)
    val where = when {
        row.source != "slack" -> "in a mail"
        place.startsWith("#") -> "in $place"
        else -> "in your chat with them"
    }
    return listOfNotNull(askWho(row), "asked", at, where).joinToString(" ")
}

private fun askedWhen(at: Long, now: Long) = when (daysFrom(now, at)) {
    0L -> when {
        hourOf(at) < NOON -> "this morning"
        hourOf(at) < AFTERNOON_END -> "this afternoon"
        else -> "this evening"
    }
    1L -> "yesterday"
    in 2 until DAYS_PER_WEEK -> "on ${dayIn(at, at, "EEEE")}"
    else -> "on ${longDate(at, now)}"
}
