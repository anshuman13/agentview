package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.JsonNull
import no.pradhan.agentview.nativeapp.codex.tasks.OldAnswer
import no.pradhan.agentview.nativeapp.codex.tasks.isRepeat
import no.pradhan.agentview.nativeapp.codex.tasks.moveRule
import no.pradhan.agentview.nativeapp.codex.tasks.movedWords
import no.pradhan.agentview.nativeapp.codex.tasks.nextRepeat
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.ui.plural

// Each action edits through the store and offers one undo.
private val UNROLL = mapOf<String, Any?>("rolls" to null, "rolled_from" to null)

// A reschedule to a future day starts over, so it clears the rollover history.
fun unrollFor(at: Long?, now: Long): Map<String, Any?> = if (at != null && at >= dayEnd(now)) UNROLL else emptyMap()

internal fun Row.col(k: String): Any? = if (k == "deleted") deleted else f[k]

// After this many moves the hub leaves a task alone, and it waits for your answer.
private const val STALE_ROLLS = 3

fun isSlid(r: Row) = (r.rolls ?: 0) >= STALE_ROLLS

// One that kept sliding starts its history over once it is open again.
private fun unrollOf(r: Row) = if (isSlid(r)) UNROLL else emptyMap()

private fun acceptPatch(r: Row): Map<String, Any?> = mapOf<String, Any?>("status" to "open") + unrollOf(r)

fun withRule(text: String, rule: String?): String {
    val rest = if (isRepeat(text)) text.replaceFirst(Regex("^[^\\n]*\\n?"), "") else text
    return if (rule != null) (if (rest.isNotEmpty()) "$rule\n$rest" else rule) else rest
}

enum class BulkKind { Done, Delete }

private class Applied(val row: Row, val patch: Map<String, Any?>, val before: Map<String, Any?>, val made: Row?)

private fun Row.matches(patch: Map<String, Any?>) =
    patch.all { (k, v) -> if (k == "deleted") deleted == (v == true) else (f[k] ?: JsonNull) == toJson(v) }

// Reopening or restoring a task the done check closed swaps auto-done for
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

// The Restore toast names where the row went.
fun restoreToast(status: Any?) = if (status == "unassigned") "Back to unassigned" else "Back to review"

fun isAutoDone(tags: String?) = "auto-done" in tags.orEmpty().split(" ")
fun wasUnassigned(tags: String?) = "was-unassigned" in tags.orEmpty().split(" ")

// Done, an ask Mordin closed before it was confirmed, or one you dropped after it kept sliding. A meeting's task nobody
// took is not.
fun isFinished(r: Row) =
    r.status == "done" || (r.status == "dismissed" && (isSlid(r) || (isAutoDone(r.tags) && !wasUnassigned(r.tags))))

data class ClosedByCodex(val label: String, val reason: String, val url: String?)

// shared/build/autoDone.ts closedByCodex: a task the done check closed shows "Closed by Mordin" with the reason and
// evidence link.
fun closedByCodex(tags: String?, text: String?): ClosedByCodex? {
    if (!isAutoDone(tags)) return null
    return noteLine("Closed by Mordin", "Closed by the done check: ", text)
}

// shared/build/autoDone.ts maybeDone: an open task whose done verdict the evidence rule turned down shows "Maybe done"
// with the reason and link.
fun maybeDone(tags: String?, text: String?): ClosedByCodex? {
    if ("maybe-done" !in tags.orEmpty().split(" ")) return null
    return noteLine("Maybe done", "Maybe done: ", text)
}

// "Not done" on a Maybe done task drops the tag and line and adds keep-open.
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

fun movedToTodayText(n: Int) = if (n == 1) "Moved to Today" else "Moved $n to Today"

const val NOT_MINE = "Marked as not mine"
const val NOTED = "Saved as a note"
const val NOTE_FAILED = "Could not save the note. The item is still here."

// "Moved to tomorrow" for one task, "Moved 3 tasks to tomorrow" for more.
private fun movedMany(said: String, n: Int) = when {
    n == 1 -> said
    said.startsWith("Moved ") -> "Moved $n tasks ${said.removePrefix("Moved ")}"
    else -> "$n tasks have no date now"
}

class TaskActions(
    internal val store: CodexStore,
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

    fun done(r: Row, said: String = "${taskTitle(r)} is done") {
        val next = nextRepeat(r, now(), store.state.value.items)
        if (next == null) {
            if (store.update(
                    r,
                    mapOf("status" to "done")
                )
            ) {
                snack(said) { store.update(r, mapOf("status" to r.status)) }
            }
            return
        }
        val made = store.capture("${next.title}\n${next.text}", "open", r.profile, next.at)
        if (made == null || !store.update(r, mapOf("status" to "done"))) return
        snack("$said · next ${whenText(next.at, now())}") {
            store.update(r, mapOf("status" to r.status))
            store.update(made, mapOf("deleted" to true))
        }
    }

    fun toTask(r: Row) = change(r, mapOf("status" to "open") + unrollFor(r.at, now()), "Moved to Today")
    fun reopen(r: Row) = change(r, reopenPatch(r.str("tags")) + unrollOf(r), "Open again")
    fun notDone(r: Row, text: String? = r.str("text")) = change(r, notDonePatch(r.str("tags"), text), "Kept open")

    // The answer about tasks that kept sliding, with one Undo. A dropped one keeps its moves, which is how Finished
    // knows it. Gives those that could not be saved.
    fun answerOld(rows: List<Row>, answer: OldAnswer, said: (Int) -> String): List<Row> {
        val t = now()
        val (saved, failed) = rows.map { r ->
            val patch = when (answer) {
                OldAnswer.Drop -> mapOf("status" to "dismissed")
                OldAnswer.Today -> mapOf("status" to "open", "at" to sameTimeToday(r.at, t)) + UNROLL
                is OldAnswer.Another -> movePatch(r, answer.shift.at(t), t)
            }
            Applied(r, patch, patch.keys.associateWith { r.col(it) }, null)
        }.partition { store.update(it.row, it.patch) }
        if (saved.isNotEmpty()) snack(said(saved.size)) { takeBack(saved) }
        return failed.map { it.row }
    }

    // Each task gets its time, with one Undo. A repeating one keeps its rule. Gives those that could not be saved.
    fun giveTimes(
        times: List<Pair<Row, Long>>,
        said: (List<Pair<Row, Long>>, List<Pair<Row, Long>>) -> String
    ): List<Pair<Row, Long>> {
        val t = now()
        val (saved, failed) = times.partition { (r, at) -> store.update(r, timePatch(at, t)) }
        val applied = saved.map { (r, at) ->
            timePatch(at, t).let { p -> Applied(r, p, p.keys.associateWith { r.col(it) }, null) }
        }
        if (saved.isNotEmpty()) snack(said(saved, failed)) { takeBack(applied) }
        return failed
    }

    private fun timePatch(at: Long, t: Long) = mapOf("at" to at) + unrollFor(at, t)

    private fun movePatch(r: Row, at: Long?, t: Long) = buildMap {
        put("at", at)
        putAll(unrollFor(at, t))
        moveRule(r.text, r.at, at, t)?.let { put("text", it) }
        if (at != null && r.status == "suggested") putAll(acceptPatch(r))
    }

    // To another due time, with the rule of a task that repeats. A task that was not confirmed yet is yours with it.
    fun reschedule(rows: List<Row>, at: Long?, said: String = movedWords(at, now())) {
        val t = now()
        val moved = rows.mapNotNull { r ->
            val patch = movePatch(r, at, t)
            Applied(r, patch, patch.keys.associateWith { r.col(it) }, null).takeIf { store.update(r, patch) }
        }
        if (moved.isEmpty()) return
        snack(movedMany(said, moved.size)) { takeBack(moved) }
    }

    fun later(r: Row, at: Long) = reschedule(listOf(r), at)
    fun snoozeLater(r: Row) = later(r, snoozeLaterAt(r.at, now(), r.profile))

    // A repeating task goes on to its next time without being done, which starts its history over.
    fun skip(r: Row, to: Long) =
        change(r, mapOf("at" to to, "moves" to null) + UNROLL, "Skipped · next ${whenText(to, now())}")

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
        val text = when (kind) {
            BulkKind.Done -> "Done ${plural(n, "task")}"
            BulkKind.Delete -> "Deleted ${plural(n, "task")}"
        }
        snack(text) {
            takeBack(applied)
        }
    }

    // A row that was changed since keeps that change.
    private fun takeBack(applied: List<Applied>) {
        for (a in applied) {
            val cur = store.current(a.row)
            if (!cur.matches(a.patch)) continue
            store.update(cur, a.before)
            a.made?.let { store.update(it, mapOf("deleted" to true)) }
        }
    }

    fun delete(r: Row) = change(r, mapOf("deleted" to true), "Deleted")
    fun accept(r: Row) = change(r, acceptPatch(r), "Added to Today")

    // One that was dropped is open again; the others go back to where they waited.
    fun restore(r: Row) {
        if (isSlid(r)) return reopen(r)
        reopenPatch(r.str("tags"), "suggested").let { change(r, it, restoreToast(it["status"])) }
    }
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
    fun edit(r: Row, patch: Map<String, Any?>) = store.update(r, patch)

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
        snack("${profileLabel(to)} now") {
            val there = store.state.value.items.firstOrNull { it.profile == to && it.id == r.id }
                ?: r.copy(profile = to)
            store.move(there, r.profile, r.str("goal"))
        }
    }
}
