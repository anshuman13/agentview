package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.net.KeyValue

const val BOARD_VIEW_PREF = "board.view"
const val BOARD_TAB_PREF = "board.tab"

// The tasks of a project, the ones that are worked on first.
private val WORK_FIRST = listOf(Column.InProgress, Column.Backlog, Column.Unrefined, Column.Done)

// What the Board shows of its tasks: the project it is filtered by, all it can be filtered by, and each tab's rows.
class BoardRows(
    val all: List<Row>,
    val projectRows: List<Row>,
    val project: String?,
    val columns: Map<Column, List<Row>>,
) {
    private val cards = linkParents(all.map { it.toCard() })
    private val byId = all.associateBy { it.id }
    private val linked = cards.associateBy { it.id }
    private val under = sortCards(cards).filter { it.parent != null }.groupBy { it.parent }
        .mapValues { (_, cards) -> cards.mapNotNull { byId[it.id] } }

    val list = projectList(projectRows.map { ProjectRow(it.id, it.title, it.boardOrder, it.madeAt) }, cards)
    val projects = projects(cards, projectRows.mapNotNull { it.title })

    fun parentOf(card: Row): Row? = linked[card.id]?.parent?.let(byId::get)

    // A subtask has the project of its task.
    fun projectOf(card: Row): String? = projectOf(linked[card.id]?.project)

    fun subtasks(card: Row): List<Row> = under[card.id].orEmpty()

    fun tasksOf(project: String): List<Row> {
        val tasks = viewCards(cards, BoardView(project), listOf(project))
        return WORK_FIRST.flatMap { tasks.getValue(it) }.mapNotNull { byId[it.id] }
    }

    fun rowOf(project: Project): Row? = projectRows.firstOrNull { it.id == project.row }
}

fun progressOf(cards: List<Row>) = Progress.of(cards.mapNotNull { it.column })

// Where you are on the Board. This phone remembers the project and the tab, and each tab keeps its own scroll place
// while the app runs.
class BoardPlace(private val kv: KeyValue) {
    private var view by mutableStateOf(readView(kv.get(BOARD_VIEW_PREF)))

    var tab by mutableStateOf(Column.of(kv.get(BOARD_TAB_PREF)) ?: Column.Unrefined)
        private set

    val new = NewTask(kv)

    // A task just made, of which a sketch is drawn as soon as its page opens, and what that shows.
    private var draws: Pair<String, String>? = null

    fun drawIn(card: String, shows: String) {
        draws = card to shows
    }

    fun takeDraw(card: String): String? = draws?.takeIf { it.first == card }?.second?.also { draws = null }

    // The list of projects keeps its place too.
    val projects = LazyListState()

    val lists = Column.entries.associateWith { LazyListState() }

    private var last: Pair<BoardView, BoardRows>? = null

    fun open(to: Column) {
        kv.put(BOARD_TAB_PREF, to.key)
        tab = to
    }

    fun filter(project: String?) {
        view = BoardView(project)
        kv.put(BOARD_VIEW_PREF, viewJson(view))
        lists.values.forEach { it.requestScrollToItem(0) }
    }

    // Grouped again only when a task or the project changed. The header and the page both ask.
    fun rows(items: List<Row>): BoardRows {
        val all = boardCards(items)
        val own = projectRows(items)
        last?.let { (by, rows) -> if (by == view && rows.all == all && rows.projectRows == own) return rows }
        val cards = all.map { it.toCard() }
        val names = own.mapNotNull { it.title }
        val byId = all.associateBy { it.id }
        val columns = viewCards(cards, view, names).mapValues { (_, column) -> column.mapNotNull { byId[it.id] } }
        return BoardRows(all, own, shownProject(cards, view, names), columns).also { last = view to it }
    }
}

// The open sheets of the Board. Tasks are named by their key.
class BoardSheets {
    var filter by mutableStateOf(false)
    var moving by mutableStateOf<String?>(null)

    // The name of a new project is asked.
    var naming by mutableStateOf(false)
}
