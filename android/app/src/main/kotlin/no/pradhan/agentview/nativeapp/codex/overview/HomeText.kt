package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.checkItems
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.setup.SetupRow
import no.pradhan.agentview.nativeapp.codex.setup.button
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.tasks.taskOrigin
import no.pradhan.agentview.nativeapp.codex.tasks.withoutEstimate
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.sessions.askText
import no.pradhan.agentview.nativeapp.sessions.folderName
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.agoShort

// The words for what needs you, in the thread, the morning brief and Go through.

fun needTitle(n: Need) = when (n) {
    is Need.Chat -> n.chat.title.ifBlank { UNTITLED }
    is Need.Ask -> withoutEstimate(shownTitle(n.row))
    is Need.Confirm -> withoutEstimate(shownTitle(n.row))
    is Need.Claim -> n.fact.str("text").orEmpty()
}

// What the chat asks or why its run waits, on one line.
fun chatAsk(c: LiveChat) = c.askText().lineSequence().firstOrNull { it.isNotBlank() }?.trim() ?: "Needs you"

// Slack gives a full name, of which the first word is enough in a row.
fun shortPerson(r: Row) = askPerson(r).let { if (r.source == "slack") it.substringBefore(' ') else it }

// The title of the meeting a task came from, or "Slack · Ada".
fun originOf(r: Row, titles: (String) -> String?) =
    taskOrigin(r.meetingId?.ifEmpty { null }?.let { "${r.profile}:$it" }, r.source, r.people, meetingTitle = titles)

private const val TO_CONFIRM = "To confirm"

internal fun joined(vararg parts: String?) = parts.filterNot { it.isNullOrEmpty() }.joinToString(" · ")

fun needLine(n: Need.Home, titles: (String) -> String?): String = when (n) {
    is Need.Chat -> chatAsk(n.chat)
    is Need.Ask -> joined(shortPerson(n.row), if (n.drafted) "reply is drafted" else null)
    is Need.Confirm -> joined(TO_CONFIRM, originOf(n.row, titles))
}

// Under Go through's title: "Ada Lovelace · #rollout · 2h ago", without the person when the title names them.
fun needWhere(n: Need, now: Long, titles: (String) -> String?): String = when (n) {
    is Need.Chat -> joined("Needs you", folderName(n.chat.cwd), agoShort(n.at, now, " ago"))
    is Need.Ask -> {
        val who = askPerson(n.row).takeUnless { shortPerson(n.row) in needTitle(n) }
        joined(who, askPlace(n.row), agoShort(n.at, now, " ago"))
    }
    is Need.Confirm -> joined(TO_CONFIRM, originOf(n.row, titles), agoShort(n.at, now, " ago"))
    is Need.Claim -> joined("Wants to remember", agoShort(n.at, now, " ago"))
}

// When a meeting that is on or starts within the hour is: "Now, until 22:35" or "In 12 min, until 22:35".
fun soonLine(m: Row, now: Long): String {
    val left = (m.startsAt ?: now) - now
    val start = if (left <= 0) "Now" else "In ${(left + MINUTE_MS - 1) / MINUTE_MS} min"
    return start + m.endsAt?.let { ", until ${clock(it)}" }.orEmpty()
}

// "1 of 3 steps done"; null for a task without steps.
fun stepsLine(r: Row): String? {
    val checks = checkItems(r.text)
    return if (checks.isEmpty()) null else "${checks.count { it.done }} of ${checks.size} steps done"
}

private const val CALENDAR = "calendar:"
private const val SCAN = "scan:"

fun isCalendar(row: String) = row.startsWith(SCAN + CALENDAR)

// A part that was never set up is only in Status, except the sign-in no chat starts without.
fun isFault(r: SetupRow) = r.state != "missing" || r.button?.kind == "signin"

// The one line for what is broken, "Work calendar is not syncing", and how many more there are; null when all is well.
// A calendar comes from the hub's scans and from the setup rows, whichever is read first.
fun faultLine(setup: List<SetupRow>, scans: List<SyncScan>): String? {
    val faults = setup.filter(::isFault)
    val calendars = (failedCalendars(scans).map { it.scan } + faults.map { it.id.removePrefix(SCAN) })
        .filter { it.startsWith(CALENDAR) }.distinct()
    val lines = calendars.map { "${profileLabel(it.removePrefix(CALENDAR))} calendar is not syncing" } +
        faults.filterNot { isCalendar(it.id) }.map { it.text.substringBefore(": ") }
    val first = lines.firstOrNull() ?: return null
    return if (lines.size > 1) "$first, ${lines.size - 1} more" else first
}
