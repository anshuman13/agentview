package no.pradhan.agentview.nativeapp.codex.board

import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row

// The card columns of an items row.
val Row.board get() = str("board")
val Row.boardOrder get() = (f["board_order"] as? JsonPrimitive)?.doubleOrNull
val Row.column get() = Column.of(board)

fun Row.toCard() = BoardCard(
    id = id,
    board = board,
    order = boardOrder,
    project = groupName,
    parent = parent,
    made = madeAt,
)

fun boardCards(items: List<Row>): List<Row> =
    items.filter { it.status == CARD && !it.deleted && it.column != null }

fun projectRows(items: List<Row>): List<Row> = items.filter { it.status == PROJECT && !it.deleted }

// Add, move, edit and delete cards; each with the snack the design asks for.
class BoardActions(
    private val store: CodexStore,
    private val say: (String, (() -> Unit)?) -> Unit,
) {
    private fun cards() = boardCards(store.state.value.items)

    // A new card lands on top of its column.
    fun add(task: NewTask, profile: String): Row? {
        val title = task.title.trim()
        if (title.isEmpty()) return null
        val first = cards().filter { it.column == task.column }.mapNotNull { it.boardOrder }.minOrNull()
        val order = first?.let { it - 1 } ?: 0.0
        return store.capture(
            title,
            CARD,
            profile,
            extra = mapOf(
                "title" to title,
                "text" to task.text.trimEnd().ifEmpty { null },
                "board" to task.column.key,
                "board_order" to order,
                "group_name" to task.project
            )
        )
    }

    // A subtask goes last under its task.
    fun addSubtask(card: Row, name: String, rows: BoardRows) {
        val title = name.trim()
        if (title.isEmpty()) return
        val others = rows.subtasks(card).map { it.toCard() }
        val values = mapOf(
            "title" to title,
            "text" to null,
            "board" to Column.Unrefined.key,
            "board_order" to dropOrder(others, others.size),
            "group_name" to rows.projectOf(card),
            "parent" to card.id
        )
        store.capture(title, CARD, card.profile, extra = values)
    }

    // A card lands at the end of its new column.
    fun move(card: Row, to: Column) {
        if (to == card.column) return
        val others = cards().filter { it.column == to }.map { it.toCard() }
        val before = mapOf("board" to card.board, "board_order" to card.boardOrder)
        val saved = store.update(card, mapOf("board" to to.key, "board_order" to dropOrder(others, others.size)))
        if (saved) say(movedText(to)) { store.update(card, before) }
    }

    fun toProject(card: Row, project: String?) {
        if (project != projectOf(card.groupName)) store.update(card, mapOf("group_name" to project))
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
