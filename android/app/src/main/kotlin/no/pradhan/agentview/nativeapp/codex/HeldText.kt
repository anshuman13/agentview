package no.pradhan.agentview.nativeapp.codex

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.decodeOrKeep
import no.pradhan.agentview.nativeapp.net.protocolJson

enum class HeldStep { Rest, Follow, Write, Clash }

private fun same(a: String, b: String) = a.trim() == b.trim()

// A field's text beside the row's texts it was filled from or wrote itself, newest last. There is more than one only
// while a write has not reached the hub. The desktop has the same rule in held.rs.
data class Held(val typed: String, val own: List<String> = listOf(typed)) {
    private val untouched get() = same(typed, own.last())

    fun step(row: String): HeldStep = when {
        same(typed, row) -> HeldStep.Rest
        same(row, own.last()) -> HeldStep.Write
        // An action's undo put back what the field held before.
        own.any { same(it, row) } -> if (untouched) HeldStep.Follow else HeldStep.Write
        untouched && own.size == 1 -> HeldStep.Follow
        else -> HeldStep.Clash
    }

    fun seen(row: String, synced: Boolean): Held = when (step(row)) {
        HeldStep.Follow -> Held(row)
        HeldStep.Clash -> this
        else -> if (synced || own.none { same(it, row) }) copy(own = listOf(row)) else this
    }

    fun wrote(text: String) = if (same(text, own.last())) this else copy(own = own + text)
}

private const val MAX_KEPT = 30

@Serializable
private data class Kept(val typed: String, val base: String)

// Typed text that waits for Keep mine or Use the other, kept across restarts; the oldest goes first.
class Unsaved(private val kv: KeyValue) {
    private val serializer = MapSerializer(String.serializer(), Kept.serializer())
    private val map = LinkedHashMap(kv.decodeOrKeep("codex.unsaved", serializer, emptyMap()))

    fun open(key: String, row: String): Held =
        map[key]?.takeIf { !same(it.typed, row) }?.let { Held(it.typed, listOf(it.base)) } ?: Held(row)

    fun keep(key: String, held: Held, row: String) {
        val waits = held.step(row) == HeldStep.Clash && held.typed.isNotBlank()
        val kept = if (waits) Kept(held.typed, held.own.last()) else null
        if (map[key] == kept) return
        map.remove(key)
        if (kept != null) map[key] = kept
        while (map.size > MAX_KEPT) map.remove(map.keys.first())
        kv.put("codex.unsaved", protocolJson.encodeToString(serializer, map))
    }
}

// One text column of a row while it is open for typing: a task's title or text, or a meeting's notes.
class HeldField(
    private val store: CodexStore,
    private val unsaved: Unsaved,
    private val row: Row,
    private val column: String
) {
    // The id without the profile, so the text is still there after the task moved to the other one.
    private val key = "${row.table}:${row.id}:$column"

    // What the row holds now.
    var other by mutableStateOf(now())
        private set
    private var held by mutableStateOf(unsaved.open(key, other))
    val typed get() = held.typed
    val clash get() = held.step(other) == HeldStep.Clash

    private fun now() = store.current(row).str(column) ?: ""

    fun type(text: String) { held = held.copy(typed = text) }

    fun follow() {
        other = now()
        held = held.seen(other, !store.current(row).dirty)
        unsaved.keep(key, held, other)
    }

    fun save() {
        other = now()
        val value = if (column == "notes") typed else typed.trim().ifEmpty { null }
        val writable = held.step(other) == HeldStep.Write && (value != null || column != "title")
        if (writable && store.update(row, mapOf(column to value))) {
            held = held.wrote(typed)
            other = now()
        }
        unsaved.keep(key, held, other)
    }

    fun settle(mine: Boolean) {
        held = if (mine) held.copy(own = listOf(other)) else Held(other)
        save()
    }

    // After an action wrote the row's text itself: the typed text gets the same change.
    fun rewritten(edit: (String) -> String) {
        val asked = clash
        other = now()
        held = (if (asked) held else held.wrote(other)).copy(typed = edit(typed))
    }
}

@Composable
fun rememberHeld(hub: Hub, row: Row, column: String): HeldField {
    val field = remember(row.key, column) { HeldField(hub.codex, hub.unsaved, row, column) }
    LaunchedEffect(row) { field.follow() }
    DisposableEffect(field) { onDispose { field.save() } }
    return field
}
