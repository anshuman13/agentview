package no.pradhan.agentview.nativeapp.codex.board

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject

// shared/board/board.ts: the planning board's rules. Cases in shared/fixtures/board-*.json run in BoardCasesTest.

// The stored values, in order. A new card lands in Unrefined.
enum class Column(val key: String, val label: String) {
    Unrefined("ideas", "Unrefined backlog"),
    Backlog("planned", "Backlog"),
    InProgress("building", "In progress"),
    Done("done", "Done");

    companion object {
        // Null for a card dropped before Delete replaced that column: the Board does not show it.
        fun of(board: String?): Column? = when (board) {
            "dropped" -> null
            "check" -> InProgress
            else -> entries.firstOrNull { it.key == board } ?: Unrefined
        }
    }
}

const val CARD = "card"

// The row of a project: title is its name, text its summary, board_order its place in the list.
const val PROJECT = "project"

// What a card needs for its place: made is its creation time, project its group_name.
data class BoardCard(
    val id: String,
    val board: String? = null,
    val order: Double? = null,
    val project: String? = null,
    // The task it is a subtask of.
    val parent: String? = null,
    val made: Long = 0,
)

fun projectOf(group: String?): String? = group?.trim()?.ifEmpty { null }

// The names that cards on the Board have, and those of the projects' own rows.
fun projects(cards: List<BoardCard>, rows: List<String> = emptyList()): List<String> =
    (cards.filter { Column.of(it.board) != null }.map { it.project } + rows).mapNotNull(::projectOf).distinct()
        .sortedWith(compareBy({ it.lowercase() }, { it }))

// The cards on the Board, each with the task it is a subtask of and that task's project. There is one level: a card
// under a subtask, or whose parent is not on the Board, stands by itself.
fun linkParents(cards: List<BoardCard>): List<BoardCard> {
    val on = cards.filter { Column.of(it.board) != null }
    val byId = on.associateBy { it.id }
    val parentOf = { c: BoardCard -> c.parent?.takeIf { it != c.id }?.let(byId::get) }
    return on.map { c ->
        val parent = parentOf(c)?.takeIf { parentOf(it) == null }
        if (parent == null) c.copy(parent = null) else c.copy(parent = parent.id, project = parent.project)
    }
}

enum class ProgressState(val key: String) { Todo("todo"), Going("going"), Done("done") }

// How far a project is by its tasks, or a task by its subtasks.
data class Progress(val done: Int, val total: Int, val state: ProgressState) {
    // Rounded down, so that 100 means all of them.
    val percent get() = if (total == 0) 0 else ALL * done / total

    companion object {
        private const val ALL = 100

        fun of(columns: List<Column>): Progress {
            val done = columns.count { it == Column.Done }
            val state = when {
                columns.isNotEmpty() && done == columns.size -> ProgressState.Done
                done > 0 || Column.InProgress in columns -> ProgressState.Going
                else -> ProgressState.Todo
            }
            return Progress(done, columns.size, state)
        }
    }
}

class ProjectRow(val id: String, val title: String?, val order: Double? = null, val made: Long = 0)

// row is null for one that only its cards name.
data class Project(val name: String, val row: String?, val progress: Progress)

// The list of projects: those with a row in their order, then the others by name. Subtasks do not count.
fun projectList(rows: List<ProjectRow>, cards: List<BoardCard>): List<Project> {
    val tasks = linkParents(cards).filter { it.parent == null }
    val own = LinkedHashMap<String, String>()
    for (r in rows.sortedWith(compareBy({ it.order ?: 0.0 }, { it.made }))) {
        projectOf(r.title)?.let { own.putIfAbsent(it, r.id) }
    }
    val columns = tasks.groupBy({ projectOf(it.project) }, { Column.of(it.board) ?: Column.Unrefined })
    return (own.keys + projects(tasks)).map { Project(it, own[it], Progress.of(columns[it].orEmpty())) }
}

// What is remembered of the Board. A view saved before the projects has other fields, which are left out.
data class BoardView(val project: String? = null)

fun readView(text: String?): BoardView {
    val o = runCatching { Json.parseToJsonElement(text ?: "{}").jsonObject }.getOrNull()
    val project = (o?.get("project") as? JsonPrimitive)?.takeIf { it.isString }?.content
    return BoardView(projectOf(project))
}

fun viewJson(v: BoardView): String = JsonObject(mapOf("project" to JsonPrimitive(v.project))).toString()

// The project to filter by: a remembered one that is gone shows all.
fun shownProject(cards: List<BoardCard>, view: BoardView, rows: List<String> = emptyList()): String? =
    view.project?.takeIf { it in projects(cards, rows) }

fun sortCards(cards: List<BoardCard>): List<BoardCard> =
    cards.sortedWith(compareBy({ it.order ?: 0.0 }, { it.made }))

// The board_order of a card dropped at index among the others of its new column.
fun dropOrder(others: List<BoardCard>, index: Int): Double {
    val orders = sortCards(others).map { it.order ?: 0.0 }
    val at = index.coerceIn(0, orders.size)
    return when {
        orders.isEmpty() -> 0.0
        at == 0 -> orders.first() - 1
        at == orders.size -> orders.last() + 1
        else -> (orders[at - 1] + orders[at]) / 2
    }
}

// Each column's shown cards in order. Subtasks are on the page of their task.
fun viewCards(
    cards: List<BoardCard>,
    view: BoardView,
    rows: List<String> = emptyList()
): Map<Column, List<BoardCard>> {
    val project = shownProject(cards, view, rows)
    val shown = sortCards(linkParents(cards))
        .filter { it.parent == null && (project == null || projectOf(it.project) == project) }
        .groupBy { Column.of(it.board) }
    return Column.entries.associateWith { shown[it].orEmpty() }
}

fun movedText(col: Column) = "Moved to ${col.label}"
