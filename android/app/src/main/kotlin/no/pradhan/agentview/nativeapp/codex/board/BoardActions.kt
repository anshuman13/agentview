package no.pradhan.agentview.nativeapp.codex.board

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import no.pradhan.agentview.nativeapp.codex.CodexStore
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SYNCED_FIELDS
import no.pradhan.agentview.nativeapp.codex.edited

// The card columns of an items row (web hub/board/boardData.ts toCard).
val Row.board get() = str("board")
val Row.boardOrder get() = (f["board_order"] as? JsonPrimitive)?.doubleOrNull
val Row.repo get() = str("repo")?.takeIf { it.isNotEmpty() }
val Row.estTokens get() = long("est_tokens")
val Row.spec get() = str("spec")?.takeIf { it.isNotEmpty() }
val Row.chatIds get() = cardChats(str("chats"))
val Row.column get() = Column.of(board)

fun Row.toCard(): BoardCard {
    val made = times["source"] ?: updatedAt
    return BoardCard(
        id = id,
        board = board,
        order = boardOrder,
        priority = priority.takeIf { it > 0 },
        repo = repo,
        made = made,
        entered = times["board"] ?: made,
        updated = updatedAt,
    )
}

// The cards of the profile the Show filter picks, both under All.
fun boardCards(items: List<Row>, profile: String?): List<Row> =
    items.filter { it.status == CARD && !it.deleted && (profile == null || it.profile == profile) }

// The board view brief: one row every device reads, kept in the work profile.
fun viewRow(briefs: List<Row>): Row? = briefs.firstOrNull { it.str("kind") == VIEW_ID && !it.deleted }

// A lane drop names the repo; Keep leaves the card's repo as it is.
sealed interface Lane {
    data object Keep : Lane
    data class To(val repo: String?) : Lane
}

// Add, move, edit, drop and delete cards, and save the view; each with the snack the design asks for.
class BoardActions(
    private val store: CodexStore,
    private val say: (String, (() -> Unit)?) -> Unit,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private fun cards() = boardCards(store.state.value.items, null)

    fun add(col: Column, title: String, profile: String, repo: String?): Row? {
        val t = title.trim()
        if (t.isEmpty()) return null
        val first = cards().filter { it.column == col }.mapNotNull { it.boardOrder }.minOrNull()
        val order = first?.let { it - 1 } ?: 0.0
        return store.capture(
            t,
            CARD,
            profile,
            extra = mapOf("board" to col.key, "board_order" to order, "repo" to repo)
        )
    }

    fun move(card: Row, to: Column, index: Int, view: BoardView, lane: Lane = Lane.Keep, announce: Boolean = true) {
        val repo = if (lane is Lane.To) lane.repo else card.repo
        val filter = if (lane is Lane.To) lane.repo else view.repo
        val others = cards().filter {
            it.column == to && it.key != card.key && (filter == null || it.repo == filter)
        }
        val order = dropOrder(others.map { it.toCard() }, index, view.order, card.toCard(), to)
        val moved = to != card.column || repo != card.repo
        if (!moved && order == card.boardOrder) return
        val before = mapOf("board" to card.board, "board_order" to card.boardOrder, "repo" to card.repo)
        val saved = store.update(card, mapOf("board" to to.key, "board_order" to order, "repo" to repo))
        if (!saved || !announce || !moved) return
        val count = cards().count { it.column == to }
        say(movedText(to, count, view.limits[to])) { store.update(card, before) }
    }

    fun edit(card: Row, patch: Map<String, Any?>) {
        if (patch.isNotEmpty()) store.update(card, patch)
    }

    fun drop(card: Row) {
        val before = mapOf("board" to card.board, "board_order" to card.boardOrder)
        if (store.update(card, mapOf("board" to Column.Dropped.key))) {
            say("Moved to Dropped") { store.update(card, before) }
        }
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
