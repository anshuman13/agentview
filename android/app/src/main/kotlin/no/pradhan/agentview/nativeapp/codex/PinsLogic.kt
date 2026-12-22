package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.meetings.othersOf
import no.pradhan.agentview.nativeapp.codex.meetings.peopleOf
import no.pradhan.agentview.nativeapp.codex.meetings.sameName
import no.pradhan.agentview.nativeapp.codex.tasks.split

// A pin's title is cut to this many characters.
private const val PIN_TITLE_MAX = 120

fun firstName(name: String) = name.trim().split(Regex("\\s+")).firstOrNull()?.ifEmpty { null } ?: name

fun pinsOf(items: List<Row>, meetings: List<Row>): List<Row> {
    val ids = meetings.map { it.key }.toSet()
    return items.filter {
        !it.deleted && it.status == "note" && it.meetingId != null && "${it.profile}:${it.meetingId}" in ids
    }.sortedByDescending { it.updatedAt }
}

// Pins save a row through the store; unpin has an undo.
class PinActions(private val store: CodexStore, private val snack: (String, (() -> Unit)?) -> Unit) {

    fun pin(text: String, m: Row): Boolean {
        val t = text.trim()
        if (t.isEmpty()) return false
        val row = store.capture(
            t,
            "note",
            m.profile,
            null,
            mapOf(
                "source" to "action",
                "people" to m.title,
                "meeting_id" to m.id,
                "title" to t.take(PIN_TITLE_MAX),
                "text" to t
            )
        )
        snack(if (row != null) "Pinned" else "Not pinned", null)
        return row != null
    }

    fun unpin(r: Row) {
        if (store.update(r, mapOf("deleted" to true))) snack("Unpinned") { store.update(r, mapOf("deleted" to false)) }
    }
}

// One group per kind, the first 3 rows of a folded group and
// Show all.
class DigestLine(val title: String, val meta: String? = null, val open: (() -> Unit)? = null)
class DigestGroup(val outcome: String, val label: String, val rows: List<DigestLine>, val open: Boolean)

const val FOLDED_ROWS = 3

fun visibleRows(g: DigestGroup, all: Boolean, capOpen: Boolean = false) = if ((g.open && !capOpen) || all) {
    g.rows
} else {
    g.rows.take(
        FOLDED_ROWS
    )
}

fun theirActions(m: Row, earlier: List<Row>): List<String> =
    earlier.flatMap { x ->
        othersOf(x).filter { o ->
            peopleOf(m).any {
                sameName(it, o.who)
            }
        }.map { "${firstName(it.who)}: ${it.what}" }
    }.distinct()
