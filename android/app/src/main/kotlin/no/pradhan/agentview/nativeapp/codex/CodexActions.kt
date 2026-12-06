package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.JsonNull
import no.pradhan.agentview.nativeapp.codex.overview.minutesText
import no.pradhan.agentview.nativeapp.codex.tasks.isRepeat
import no.pradhan.agentview.nativeapp.codex.tasks.nextRepeat
import no.pradhan.agentview.nativeapp.codex.tasks.split
import no.pradhan.agentview.nativeapp.ui.plural

// web/src/hub/useActions.ts: each action edits through the store and offers one undo.
private val UNROLL = mapOf("rolls" to null, "rolled_from" to null)

// A reschedule to a future day starts over, so it clears the rollover history.
fun unrollFor(at: Long?, now: Long): Map<String, Any?> = if (at != null && at >= dayEnd(now)) UNROLL else emptyMap()

private fun Row.col(k: String): Any? = if (k == "deleted") deleted else f[k]

// web codex/meetings/ActionRow.tsx: at this many rolls a task goes back to review, and accepting it clears its rolls.
private const val STALE_ROLLS = 3

private fun acceptPatch(r: Row): Map<String, Any?> =
    mapOf<String, Any?>("status" to "open") + if ((r.rolls ?: 0) >= STALE_ROLLS) UNROLL else emptyMap()

// The notes with the "Repeats:" first line set, replaced or (rule null) removed.
fun withRule(text: String, rule: String?): String {
    val rest = if (isRepeat(text)) text.replaceFirst(Regex("^[^\\n]*\\n?"), "") else text
    return if (rule != null) (if (rest.isNotEmpty()) "$rule\n$rest" else rule) else rest
}

enum class BulkKind { Done, Tomorrow, Snooze, Delete }

private class Applied(val row: Row, val patch: Map<String, Any?>, val before: Map<String, Any?>, val made: Row?)

private fun Row.matches(patch: Map<String, Any?>) =
    patch.all { (k, v) -> if (k == "deleted") deleted == (v == true) else (f[k] ?: JsonNull) == toJson(v) }

// shared/build/autoDone.ts reopenPatch: reopening or restoring a task the done check closed swaps auto-done for
// keep-open.
fun reopenPatch(tags: String?, status: String = "open"): Map<String, Any?> {
    val list = tags.orEmpty().split(" ").filter { it.isNotEmpty() }
    if ("auto-done" !in list) return mapOf("status" to status)
    val back = status == "suggested" && "was-unassigned" in list
    return mapOf(
        "status" to if (back) "unassigned" else status,
        "tags" to list.filter {
            it != "was-unassigned" && it != "aged-out"
        }.map { if (it == "auto-done") "keep-open" else it }.distinct().joinToString(" ")
    )
}

// shared/build/autoDone.ts restoreToast: the Restore toast names where the row went.
fun restoreToast(status: Any?) = if (status == "unassigned") "Back to unassigned" else "Back to review"

fun isAutoDone(tags: String?) = "auto-done" in tags.orEmpty().split(" ")
fun wasUnassigned(tags: String?) = "was-unassigned" in tags.orEmpty().split(" ")

data class ClosedByCodex(val label: String, val reason: String, val url: String?)

// shared/build/autoDone.ts closedByCodex: a task the done check closed shows "Closed by Codex" with the reason and
// evidence link.
fun closedByCodex(tags: String?, text: String?): ClosedByCodex? {
    if (!isAutoDone(tags)) return null
    return noteLine("Closed by Codex", "Closed by the done check: ", text)
}

// shared/build/autoDone.ts maybeDone: an open task whose done verdict the evidence rule turned down shows "Maybe done"
// with the reason and link.
fun maybeDone(tags: String?, text: String?): ClosedByCodex? {
    if ("maybe-done" !in tags.orEmpty().split(" ")) return null
    return noteLine("Maybe done", "Maybe done: ", text)
}

// shared/build/autoDone.ts notDonePatch: "Not done" on a Maybe done task drops the tag and line and adds keep-open.
fun notDonePatch(tags: String?, text: String?): Map<String, Any?> {
    val list = tags.orEmpty().split(" ").filter { it.isNotEmpty() && it != "maybe-done" }
    val body = text.orEmpty().split("\n").filterNot { it.startsWith("Maybe done: ") }.joinToString("\n").trim()
    return mapOf("tags" to (list + "keep-open").distinct().joinToString(" "), "text" to body)
}

private fun noteLine(label: String, prefix: String, text: String?): ClosedByCodex {
    val line = text.orEmpty().split("\n").lastOrNull { it.startsWith(prefix) }?.removePrefix(prefix)?.trim().orEmpty()
    val m = Regex("^(.*?)\\s*(https?://\\S+)$").find(line)
    return ClosedByCodex(label, m?.groupValues?.get(1) ?: line, m?.groupValues?.get(2))
}

data class ClosedMeta(val text: String, val url: String?)

// web taskMeta.ts closedMeta: "Closed by Codex · <reason>" and the evidence link on a done or dismissed task the done
// check closed, "Maybe done · <reason>" and the link on an open one whose done verdict the evidence rule turned down.
fun closedMeta(row: Row): ClosedMeta? {
    val closed = row.status == "done" || row.status == "dismissed"
    val c = (if (closed) closedByCodex(row.tags, row.text) else maybeDone(row.tags, row.text)) ?: return null
    return ClosedMeta(if (c.reason.isNotEmpty()) "${c.label} · ${c.reason}" else c.label, c.url)
}

fun movedToTodayText(n: Int) = if (n == 1) "Moved to Today" else "Moved $n to Today"

const val NOTED = "Saved as a note"
const val NOTE_FAILED = "Could not save the note. The item is still here."

class TaskActions(
    private val store: CodexStore,
    private val snack: (String, (() -> Unit)?) -> Unit,
    private val now: () -> Long = System::currentTimeMillis
) {
    fun change(r: Row, patch: Map<String, Any?>, text: String) {
        val before = patch.keys.associateWith { r.col(it) }
        if (store.update(r, patch)) snack(text) { store.update(r, before) }
    }

    fun create(r: Row, text: String) {
        if (store.add(r)) snack(text) { store.update(r, mapOf("deleted" to true)) }
    }

    fun done(r: Row) {
        val next = nextRepeat(r, now(), store.state.value.items)
        if (next == null) {
            if (store.update(
                    r,
                    mapOf("status" to "done")
                )
            ) {
                snack("Done") { store.update(r, mapOf("status" to r.status)) }
            }
            return
        }
        val made = store.capture("${next.title}\n${next.text}", "open", r.profile, next.at)
        if (made == null || !store.update(r, mapOf("status" to "done"))) return
        snack("Done · next ${whenText(next.at, now())}") {
            store.update(r, mapOf("status" to r.status))
            store.update(made, mapOf("deleted" to true))
        }
    }

    fun toTask(r: Row) = change(r, mapOf("status" to "open") + unrollFor(r.at, now()), "Moved to Today")
    fun reopen(r: Row) = change(r, reopenPatch(r.str("tags")), "Moved back to Today")
    fun notDone(r: Row, text: String? = r.str("text")) = change(r, notDonePatch(r.str("tags"), text), "Kept open")
    fun logTime(
        r: Row,
        minutes: Long
    ) = change(r, mapOf("spent" to (r.long("spent") ?: 0L) + minutes), "Logged ${minutesText(minutes)}")
    fun snooze(
        r: Row,
        at: Long
    ) = change(r, mapOf("at" to at) + unrollFor(at, now()), "Snoozed to ${whenText(at, now())}")
    fun tomorrow(r: Row) {
        val at = nextNine(now(), r.profile)
        change(r, mapOf("at" to at, "rolls" to null, "rolled_from" to null), "Moved to ${whenText(at, now())}")
    }
    fun snoozeLater(r: Row) = snooze(r, snoozeLaterAt(r.at, now(), r.profile))
    fun due(
        r: Row,
        at: Long?,
        text: String? = null
    ) = change(
        r,
        mapOf("at" to at) + unrollFor(at, now()) + (if (text != null) mapOf("text" to text) else emptyMap()),
        if (at == null) "Due time cleared" else "Due ${whenText(at, now())}"
    )
    fun clear(rows: List<Row>) {
        val done = rows.filter { store.update(it, mapOf("deleted" to true)) }
        if (done.isNotEmpty()) {
            snack(
                "Cleared ${done.size}"
            ) { done.forEach { store.update(it, mapOf("deleted" to false)) } }
        }
    }

    // One action on every selected task with one snack and one undo; undo skips a row edited since.
    fun bulk(rows: List<Row>, kind: BulkKind) {
        val t = now()
        val applied = ArrayList<Applied>()
        for (r in rows) {
            var made: Row? = null
            val patch = when (kind) {
                BulkKind.Done -> {
                    val next = nextRepeat(r, t, store.state.value.items)
                    if (next != null) {
                        made = store.capture("${next.title}\n${next.text}", "open", r.profile, next.at) ?: continue
                    }
                    mapOf("status" to "done")
                }
                BulkKind.Tomorrow -> mapOf<String, Any?>("at" to nextNine(t, r.profile)) + UNROLL
                BulkKind.Snooze -> snoozeLaterAt(
                    r.at,
                    t,
                    r.profile
                ).let { mapOf<String, Any?>("at" to it) + unrollFor(it, t) }
                BulkKind.Delete -> mapOf("deleted" to true)
            }
            val before = patch.keys.associateWith { r.col(it) }
            if (store.update(r, patch)) {
                applied.add(Applied(r, patch, before, made))
            } else {
                made?.let {
                    store.update(it, mapOf("deleted" to true))
                }
            }
        }
        val n = applied.size
        if (n == 0) return
        val first = rows.first()
        val text = when (kind) {
            BulkKind.Done -> "Done ${plural(n, "task")}"
            BulkKind.Tomorrow -> "Moved ${plural(n, "task")} to ${whenText(nextNine(t, first.profile), t)}"
            BulkKind.Snooze -> "Snoozed ${plural(n, "task")}"
            BulkKind.Delete -> "Deleted ${plural(n, "task")}"
        }
        snack(text) {
            for (a in applied) {
                val cur = store.current(a.row)
                if (!cur.matches(a.patch)) continue
                store.update(cur, a.before)
                a.made?.let { store.update(it, mapOf("deleted" to true)) }
            }
        }
    }
    fun delete(r: Row) = change(r, mapOf("deleted" to true), "Deleted")
    fun accept(r: Row) = change(r, acceptPatch(r), "Added to Today")
    fun restore(r: Row) = reopenPatch(r.str("tags"), "suggested").let { change(r, it, restoreToast(it["status"])) }
    fun dismiss(r: Row, text: String = "Dismissed") = change(r, mapOf("status" to "dismissed"), text)
    fun toNote(r: Row) {
        if (store.update(r, mapOf("status" to "note"))) {
            snack(NOTED) {
                store.update(r, mapOf("status" to "suggested"))
            }
        } else {
            say(NOTE_FAILED)
        }
    }
    fun addNote(text: String, profile: String) {
        store.capture(text.trim(), "note", profile)
    }
    fun deleteNote(r: Row) = change(r, mapOf("deleted" to true), "Note deleted")
    fun undoable(text: String, undo: () -> Unit) = snack(text, undo)
    fun say(text: String) = snack(text, null)
    fun snoozeAsk(
        r: Row,
        until: Long
    ) = change(r, mapOf("snoozed_until" to until), "Snoozed to ${whenText(until, now())}")

    // Dismissing keeps the drafts and sends nothing; one undo restores each row whose status has not changed since.
    fun dismissAll(rows: List<Row>) {
        val done = rows.filter { store.update(it, mapOf("status" to "dismissed")) }
        if (done.isEmpty()) return
        snack("${done.size} dismissed") {
            done.forEach { r ->
                val cur = store.current(r)
                if (cur.status == "dismissed") store.update(cur, mapOf("status" to r.status))
            }
        }
    }

    // A meeting's unassigned rows go to Not mine with one snack; undo puts back each row still dismissed.
    fun notMineAll(rows: List<Row>) {
        val done = rows.filter { store.update(it, mapOf("status" to "dismissed")) }
        if (done.isEmpty()) return
        snack(if (done.size == 1) "Moved to Not mine" else "Moved ${done.size} to Not mine") {
            done.forEach { r ->
                val cur = store.current(r)
                if (cur.status == "dismissed") store.update(cur, mapOf("status" to "unassigned"))
            }
        }
    }

    // Rows the hub dropped go back to Unassigned with one snack; undo puts back status and tags of each row still
    // unassigned.
    fun restoreAll(rows: List<Row>) {
        val done = rows.filter { store.update(it, reopenPatch(it.str("tags"), "suggested")) }
        if (done.isEmpty()) return
        snack(if (done.size == 1) "Back to unassigned" else "${done.size} back to unassigned") {
            done.forEach { r ->
                val cur = store.current(r)
                if (cur.status == "unassigned") store.update(cur, mapOf("status" to r.status, "tags" to r.str("tags")))
            }
        }
    }
    fun acceptAll(rows: List<Row>) {
        val done = rows.filter { store.update(it, acceptPatch(it)) }
        if (done.isEmpty()) return
        snack("${done.size} added to Today") {
            done.forEach { r ->
                val cur = store.current(r)
                if (cur.status == "open") store.update(cur, acceptPatch(r).keys.associateWith { r.col(it) })
            }
        }
    }
    fun edit(r: Row, patch: Map<String, Any?>) { store.update(r, patch) }

    // Overdue tasks move to today at their own time of day, with one undo for all of them.
    // A week strip tap in selection mode: every picked task to that day, keeping its time, with one undo.
    fun moveToDay(rows: List<Row>, day: Long, label: String) {
        val moved = rows.mapNotNull { r -> moveToDay(r.at, day)?.let { r to it } }
        val before = moved.map { (r, _) ->
            r to mapOf("at" to r.at, "rolls" to r.rolls, "rolled_from" to r.f["rolled_from"])
        }
        var any = false
        for ((r, at) in moved) any = store.update(r, mapOf("at" to at) + UNROLL) || any
        if (any) {
            snack(if (moved.size == 1) "Moved to $label" else "Moved ${moved.size} to $label") {
                before.forEach { (r, prev) -> store.update(r, prev) }
            }
        }
    }

    fun moveToToday(rows: List<Row>) {
        val t = now()
        val before = rows.map { r -> r to mapOf("at" to r.at, "rolls" to r.rolls, "rolled_from" to r.f["rolled_from"]) }
        var any = false
        for (r in rows) any = store.update(r, mapOf("at" to todayAt(r.at, t)) + UNROLL) || any
        if (any) snack(movedToTodayText(rows.size)) { before.forEach { (r, prev) -> store.update(r, prev) } }
    }

    // web doToday: an undated task gets today's 09:00 slot (date only), as dropping it on Today does.
    fun doToday(r: Row) = change(r, mapOf("at" to nineToday(now())) + UNROLL, "Moved to Today")

    fun move(r: Row, to: String) {
        if (!store.move(r, to)) return
        snack("Moved to ${if (to == WORK) "Work" else "Personal"}") {
            val there = store.state.value.items.firstOrNull { it.profile == to && it.id == r.id }
                ?: r.copy(profile = to)
            store.move(there, r.profile, r.str("goal"))
        }
    }
}
