package no.pradhan.agentview.nativeapp.codex.board

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SYNCED_FIELDS
import no.pradhan.agentview.nativeapp.codex.edited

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

fun viewRow(briefs: List<Row>): Row? = briefs.firstOrNull { it.str("kind") == VIEW_ID && !it.deleted }

// Add, move, edit and delete cards, and save the view; each with the snack the design asks for.
class BoardActions(
    private val store: CodexStore,
    private val say: (String, (() -> Unit)?) -> Unit,
    private val now: () -> Long = System::currentTimeMillis,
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

    // project: the one the Board is filtered by, since index counts the shown cards.
    fun move(card: Row, to: Column, index: Int, project: String?) {
        val others = cards().filter {
            it.column == to && it.key != card.key && (project == null || projectOf(it.groupName) == project)
        }
        val order = dropOrder(others.map { it.toCard() }, index)
        val moved = to != card.column
        if (!moved && order == card.boardOrder) return
        val before = mapOf("board" to card.board, "board_order" to card.boardOrder)
        val saved = store.update(card, mapOf("board" to to.key, "board_order" to order))
        if (saved && moved) say(movedText(to)) { store.update(card, before) }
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
            say("Card deleted") { store.update(card, mapOf("deleted" to false)) }
        }
    }

    fun saveView(view: BoardView) {
        val text = viewJson(view)
        val row = viewRow(store.state.value.briefs)
        if (row != null) {
            store.update(row, mapOf("kind" to VIEW_ID, "text" to text))
            return
        }
        val t = now()
        val blank = Row(
            "briefs",
            VIEW_ID,
            "work",
            updatedAt = t,
            f = SYNCED_FIELDS.getValue("briefs").associateWith { JsonNull }
        )
        store.add(edited(blank, mapOf("kind" to VIEW_ID, "text" to text), t))
    }
}
