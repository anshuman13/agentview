package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.checkItems
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.rowProfile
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
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale

// The words of Home and Go through.

private val DATE = DateTimeFormatter.ofPattern("EEEE d MMMM", Locale.ENGLISH)

// Home's title: "Tuesday 22 December".
fun homeTitle(now: Long): String = DATE.format(Instant.ofEpochMilli(now).atZone(codexZone))

fun needTitle(n: Need) = when (n) {
    is Need.Chat -> n.chat.title.ifBlank { UNTITLED }
    is Need.Ask -> withoutEstimate(shownTitle(n.row))
    is Need.Confirm -> withoutEstimate(shownTitle(n.row))
    is Need.Claim -> n.fact.str("text").orEmpty()
}

// What the chat asks or why its run waits, on one line.
fun chatAsk(c: LiveChat) = c.askText().lineSequence().firstOrNull { it.isNotBlank() }?.trim() ?: "Needs you"

// Slack gives a full name, of which the first word is enough in a row.
private fun shortPerson(r: Row) = askPerson(r).let { if (r.source == "slack") it.substringBefore(' ') else it }

// The title of the meeting a task came from, or "Slack · Ada".
fun originOf(r: Row, titles: (String) -> String?) =
    taskOrigin(r.meetingId?.ifEmpty { null }?.let { "${r.profile}:$it" }, r.source, r.people, titles)

private const val TO_CONFIRM = "To confirm"

private fun joined(vararg parts: String?) = parts.filterNot { it.isNullOrEmpty() }.joinToString(" · ")

fun needLine(n: Need.Home, titles: (String) -> String?): String = when (n) {
    is Need.Chat -> chatAsk(n.chat)
    is Need.Ask -> joined(shortPerson(n.row), if (n.drafted) "reply is drafted" else null)
    is Need.Confirm -> joined(TO_CONFIRM, originOf(n.row, titles))
}

// Under Go through's title: "Ada Lovelace · #rollout · 2h ago".
fun needWhere(n: Need, now: Long, titles: (String) -> String?): String = when (n) {
    is Need.Chat -> joined("Needs you", folderName(n.chat.cwd), agoShort(n.at, now, " ago"))
    is Need.Ask -> joined(askPerson(n.row), askPlace(n.row), agoShort(n.at, now, " ago"))
    is Need.Confirm -> joined(TO_CONFIRM, originOf(n.row, titles), agoShort(n.at, now, " ago"))
    is Need.Claim -> joined("Wants to remember", agoShort(n.at, now, " ago"))
}

// The card's line: "Now, until 22:35" or "In 12 min, until 22:35".
fun soonLine(m: Row, now: Long): String {
    val left = (m.startsAt ?: now) - now
    val start = if (left <= 0) "Now" else "In ${(left + MINUTE_MS - 1) / MINUTE_MS} min"
    return start + m.endsAt?.let { ", until ${clock(it)}" }.orEmpty()
}

fun dayTitle(r: Row) = if (r.table == "meetings") meetingTitle(r) else withoutEstimate(shownTitle(r))

private fun stepsLine(r: Row): String? {
    val checks = checkItems(r.text)
    return if (checks.isEmpty()) null else "${checks.count { it.done }} of ${checks.size} steps done"
}

// The one muted line of a row of Today. all: work and personal are shown together, so a task says which it is.
fun dayLine(d: DayRow, now: Long, all: Boolean, titles: (String) -> String?): String? {
    val r = d.row
    return when {
        r.table != "meetings" ->
            stepsLine(r) ?: originOf(r, titles).ifEmpty { if (all) rowProfile(r.profile) else null }
        d.at == null -> "All day"
        d.at <= now -> soonLine(r, now)
        else -> "Meeting"
    }
}

// What is left under Today: "2 more today, 4 from earlier days"; null when nothing is.
fun leftLine(more: Int, earlier: Int): String? = listOfNotNull(
    if (more > 0) "$more more today" else null,
    if (earlier > 0) "$earlier from earlier days" else null
).joinToString(", ").ifEmpty { null }

private const val CALENDAR = "calendar:"
private const val SCAN = "scan:"

// A part that was never set up is only in Status, except the sign-in no chat starts without.
private fun isFault(r: SetupRow) = r.state != "missing" || r.button?.kind == "signin"

// The one line for what is broken, "Work calendar is not syncing", and how many more there are; null when all is well.
// A calendar comes from the hub's scans and from the setup rows, whichever is read first.
fun faultLine(setup: List<SetupRow>, scans: List<SyncScan>): String? {
    val faults = setup.filter(::isFault)
    val calendars = (failedCalendars(scans).map { it.scan } + faults.map { it.id.removePrefix(SCAN) })
        .filter { it.startsWith(CALENDAR) }.distinct()
    val lines = calendars.map { "${profileLabel(it.removePrefix(CALENDAR))} calendar is not syncing" } +
        faults.filterNot { it.id.startsWith(SCAN + CALENDAR) }.map { it.text.substringBefore(": ") }
    val first = lines.firstOrNull() ?: return null
    return if (lines.size > 1) "$first, ${lines.size - 1} more" else first
}
