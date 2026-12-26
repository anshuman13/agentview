package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.wiki.Change
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewOps
import no.pradhan.agentview.nativeapp.codex.wiki.rejectChanges

// What the Undo of a memory that was saved at once writes, so the hub does not learn the same rule again.
const val UNDONE = "Undone"

// Each change of a memory, with one Undo.
class MemoryOps(
    private val store: CodexStore,
    private val snack: (String, (() -> Unit)?) -> Unit,
    private val now: () -> Long = System::currentTimeMillis,
    // Undo brought a suggestion back, by its key.
    private val onBack: (String) -> Unit = {}
) {
    private val actions = TaskActions(store, snack)
    private val review = ReviewOps(store, snack, "memory", "memories")

    // All of them with one Undo. False when nothing can be written here.
    internal fun run(changes: List<Change>, text: String, decided: String? = null): Boolean {
        val saved = changes.filter { store.update(it.row, it.patch) }
        if (saved.isNotEmpty()) {
            snack(text) {
                saved.reversed().forEach { store.update(it.row, it.undo) }
                decided?.let(onBack)
            }
        }
        return saved.isNotEmpty()
    }

    fun approve(f: Row) =
        run(approvedAs(f, f.str("text").orEmpty(), store.state.value.facts, now()), "Saved", f.key)
    fun reject(f: Row) = run(
        rejectChanges(listOf(f), emptyList(), store.state.value.facts, at = now()),
        "Rejected. It is not suggested again.",
        f.key
    )
    fun edit(f: Row, text: String) = review.edit(f, text)
    fun pin(f: Row) = actions.change(f, mapOf("pinned" to now()), "Pinned")
    fun unpin(f: Row) = actions.change(f, mapOf("pinned" to null), "Unpinned")
    fun retire(f: Row) = run(listOf(retiredNow(f, now())), "Retired")
    fun restore(f: Row) = actions.change(f, mapOf("state" to null), "Memory restored")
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
