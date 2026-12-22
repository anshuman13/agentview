package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewOps

// What the Undo of a memory that was saved at once writes, so the hub does not learn the same rule again.
const val UNDONE = "Undone"

// Each change of a memory, with one Undo.
class MemoryOps(
    store: CodexStore,
    snack: (String, (() -> Unit)?) -> Unit,
    private val now: () -> Long = System::currentTimeMillis
) {
    private val actions = TaskActions(store, snack)
    private val review = ReviewOps(store, snack, "memory", "memories")

    fun approve(f: Row) = review.approve(listOf(f))
    fun reject(f: Row) = review.reject(listOf(f))
    fun edit(f: Row, text: String) = review.edit(f, text)
    fun pin(f: Row) = actions.change(f, mapOf("pinned" to now()), "Pinned")
    fun unpin(f: Row) = actions.change(f, mapOf("pinned" to null), "Unpinned")
    fun retire(f: Row) = actions.change(f, mapOf("state" to "retired"), "Memory retired")
    fun restore(f: Row) = actions.change(f, mapOf("state" to null), "Memory restored")
    fun confirm(f: Row) = actions.change(f, mapOf("at" to now()), "Memory confirmed")
    fun resolve(f: Row) = actions.change(f, mapOf("contested" to null), "Marked as resolved")
    fun undoSaved(f: Row) = actions.change(
        f,
        mapOf("state" to "rejected", "decided_at" to now(), "reject_reason" to UNDONE),
        "Memory removed"
    )
}

@Composable
internal fun rememberMemoryOps(hub: Hub): MemoryOps =
    remember(hub) { MemoryOps(hub.codex, { text, undo -> hub.notify(text, undo) }) }
