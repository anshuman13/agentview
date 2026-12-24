package no.pradhan.agentview.nativeapp.codex.board

import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row

// The card columns of an items row.
val Row.board get() = str("board")
val Row.boardOrder get() = (f["board_order"] as? JsonPrimitive)?.doubleOrNull
val Row.repo get() = str("repo")?.takeIf { it.isNotEmpty() }
val Row.estTokens get() = long("est_tokens")
val Row.spec get() = str("spec")?.takeIf { it.isNotEmpty() }
val Row.chatIds get() = cardChats(str("chats"))
val Row.column get() = Column.of(board)

fun Row.toCard() = BoardCard(
    id = id,
    board = board,
    order = boardOrder,
    project = groupName,
    made = times["source"] ?: updatedAt,
)

fun boardCards(items: List<Row>): List<Row> =
    items.filter { it.status == CARD && !it.deleted && it.column != null }

// Add, move, edit and delete cards; each with the snack the design asks for.
class BoardActions(
    private val store: CodexStore,
    private val say: (String, (() -> Unit)?) -> Unit,
) {
    private fun cards() = boardCards(store.state.value.items)

    fun add(col: Column, title: String, profile: String, project: String?): Row? {
        val t = title.trim()
        if (t.isEmpty()) return null
        val first = cards().filter { it.column == col }.mapNotNull { it.boardOrder }.minOrNull()
        val order = first?.let { it - 1 } ?: 0.0
        return store.capture(
            t,
            CARD,
            profile,
            extra = mapOf("board" to col.key, "board_order" to order, "group_name" to project)
        )
    }

    // A card lands at the end of its new column.
    fun move(card: Row, to: Column) {
        if (to == card.column) return
        val others = cards().filter { it.column == to }.map { it.toCard() }
        val before = mapOf("board" to card.board, "board_order" to card.boardOrder)
        val saved = store.update(card, mapOf("board" to to.key, "board_order" to dropOrder(others, others.size)))
        if (saved) say(movedText(to)) { store.update(card, before) }
    }

    fun edit(card: Row, patch: Map<String, Any?>) {
        if (patch.isNotEmpty()) store.update(card, patch)
    }

    fun remove(card: Row) {
        if (store.update(
                card,
                mapOf("deleted" to true)
            )
        ) {
            say("Task deleted") { store.update(card, mapOf("deleted" to false)) }
        }
    }
}
