package no.pradhan.agentview.nativeapp.codex.memory

import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.wiki.Change
import no.pradhan.agentview.nativeapp.codex.wiki.rejectChanges

// What the Undo of a memory that was saved at once writes, so the hub does not learn the same rule again.
const val UNDONE = "Undone"

internal const val SAVED_NEW = "Saved. New chats know it from now on."

// Each change of a memory, with one Undo.
class MemoryOps(
    private val store: CodexStore,
    private val snack: (String, (() -> Unit)?) -> Unit,
    private val now: () -> Long = System::currentTimeMillis,
    // Undo brought a suggestion back, by its key.
    private val onBack: (String) -> Unit = {}
) {
    private val actions = TaskActions(store, snack)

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
    fun pin(f: Row) = actions.change(f, mapOf("pinned" to now()), "Pinned. It stands first in the list.")
    fun unpin(f: Row) = actions.change(f, mapOf("pinned" to null), "Unpinned")
    fun retire(f: Row) = run(listOf(retiredNow(f, now())), "Retired. New chats are not told it.")
    fun restore(f: Row) = run(listOf(restoredNow(f, now())), "Restored")
    fun resolve(f: Row) = actions.change(f, mapOf("contested" to null), SAVED_NEW)
    fun undoSaved(f: Row) = actions.change(
        f,
        mapOf("state" to "rejected", "decided_at" to now(), "reject_reason" to UNDONE),
        "Memory removed"
    )
}
