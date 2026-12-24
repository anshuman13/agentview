package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.net.KeyValue

const val BOARD_VIEW_PREF = "board.view"
const val BOARD_TAB_PREF = "board.tab"

// What the Board shows of its tasks: the project it is filtered by, all it can be filtered by, and each tab's rows.
class BoardRows(
    val all: List<Row>,
    val project: String?,
    val projects: List<String>,
    val columns: Map<Column, List<Row>>,
)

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
        last?.let { (by, rows) -> if (by == view && rows.all == all) return rows }
        val cards = all.map { it.toCard() }
        val byId = all.associateBy { it.id }
        val columns = viewCards(cards, view).mapValues { (_, column) -> column.mapNotNull { byId[it.id] } }
        return BoardRows(all, shownProject(cards, view), projects(cards), columns).also { last = view to it }
    }
}

// The open sheets of the Board. Tasks are named by their key.
class BoardSheets {
    var filter by mutableStateOf(false)
    var moving by mutableStateOf<String?>(null)
}
