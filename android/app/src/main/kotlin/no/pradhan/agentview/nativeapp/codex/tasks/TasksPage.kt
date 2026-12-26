package no.pradhan.agentview.nativeapp.codex.tasks

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.RowPick
import no.pradhan.agentview.nativeapp.codex.SelectionBar
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.TaskMenu
import no.pradhan.agentview.nativeapp.codex.TaskRowView
import no.pradhan.agentview.nativeapp.codex.chosenRows
import no.pradhan.agentview.nativeapp.codex.isLateRow
import no.pradhan.agentview.nativeapp.codex.neverSynced
import no.pradhan.agentview.nativeapp.codex.sheets.MoveSheet
import no.pradhan.agentview.nativeapp.codex.thread.Leads
import no.pradhan.agentview.nativeapp.codex.togglePick
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The pages over the Tasks tab, as routes. ALL_FIND opens All tasks with the keyboard up.
const val TASKS_ROUTE = "tasks:"
const val ALL_FIND = "tasks:find"
private const val ALL_ROUTE = "tasks:all"
private const val WEEK_ROUTE = "tasks:week"
private const val THIS_WEEK_ROUTE = "tasks:thisweek"
private const val LATER_ROUTE = "tasks:later"
private const val DAY_ROUTE = "tasks:day:"
const val OLD_ROUTE = "tasks:old"

fun routeOf(view: TaskView, today: String): String? = when (view) {
    TaskView.Today -> today
    TaskView.Week -> WEEK_ROUTE
    is TaskView.Day -> "$DAY_ROUTE${view.at}"
    is TaskView.All -> ALL_ROUTE
    TaskView.ThisWeek -> THIS_WEEK_ROUTE
    TaskView.Later -> LATER_ROUTE
    is TaskView.Old -> OLD_ROUTE
    TaskView.First, TaskView.More -> null
}

fun viewOf(route: String?): TaskView = when {
    route == null -> TaskView.First
    route == WEEK_ROUTE -> TaskView.Week
    route == THIS_WEEK_ROUTE -> TaskView.ThisWeek
    route == LATER_ROUTE -> TaskView.Later
    route == OLD_ROUTE -> TaskView.Old()
    route.startsWith(DAY_ROUTE) -> TaskView.Day(route.removePrefix(DAY_ROUTE).toLongOrNull() ?: 0L)
    else -> TaskView.All()
}

fun titleOf(view: TaskView, now: Long) = when (view) {
    TaskView.Week -> "The week"
    is TaskView.Day -> dayName(view.at, now)
    is TaskView.All -> "All tasks"
    TaskView.ThisWeek -> "This week"
    TaskView.Later -> "Later"
    is TaskView.Old -> WAITING
    TaskView.First, TaskView.Today, TaskView.More -> "Tasks"
}

// The picked rows; keys is null while none are being picked.
internal class TaskPicks(val keys: Set<String>?, val set: (Set<String>?) -> Unit)

// Where the pages of Tasks lead. add opens the sheet for a new task, on the given day, and is null where nothing can be
// written; found keeps a search that led to a task.
internal class TaskLinks(
    val open: (Row) -> Unit,
    val go: (TaskView) -> Unit,
    val back: () -> Unit,
    val add: ((Long?) -> Unit)?,
    val reads: () -> Unit,
    val found: (String, Row) -> Unit,
    val retry: () -> Unit
)

// The Tasks tab or a page over it, which has a header of its own.
@Composable
internal fun TasksPage(
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    route: String?,
    picks: TaskPicks,
    links: TaskLinks
) = Column(Modifier.fillMaxSize()) {
    val view = viewOf(route)
    if (view is TaskView.Old) return@Column OldTasksPage(st, profile, now, actions, picks, links)
    if (view != TaskView.First) {
        PageHeader(titleOf(view, now), links.back) {
            val adds = view == TaskView.Week || view is TaskView.All
            links.add?.takeIf { adds }?.let { add -> IconBtn("add", "Add task", { add(null) }) }
        }
    }
    if (view is TaskView.All) {
        AllTasks(st, profile, now, actions, route == ALL_FIND, picks, links)
    } else {
        OnePage(st, profile, view, TaskList(now, actions, picks, links.open), links)
    }
}

@Composable
private fun OnePage(st: CodexState, profile: String?, view: TaskView, list: TaskList, links: TaskLinks) {
    val now = list.now
    val page = remember(st.items, profile, view, now / MINUTE_MS) { taskPage(st.items, profile, view, now) }
    if (page.note == NO_TASKS && neverSynced(st)) return NotLoaded(links.retry)
    val start = @Composable { StartRow(links) }
    TaskRows(page, list, links.go, start.takeIf { page.note == NO_TASKS }, view == TaskView.First) {
        val day = (view as? TaskView.Day)?.at ?: return@TaskRows
        links.add?.let { add -> item(key = "to-day") { AddTo(day, now, add) } }
    }
}

// What to do while there is no task at all.
@Composable
private fun StartRow(links: TaskLinks) = Row(
    Modifier.padding(horizontal = Tokens.listPad),
    Arrangement.spacedBy(Tokens.sp4)
) {
    links.add?.let { add -> Button("Add task", { add(null) }, variant = ButtonVariant.Filled) }
    Button("Choose what Mordin reads", links.reads, variant = ButtonVariant.Plain)
}

@Composable
private fun AddTo(day: Long, now: Long, add: (Long?) -> Unit) {
    val name = dayName(day, now).let { if (it == "Tomorrow") it.lowercase() else it }
    Button("Add a task for $name", { add(day) }, Modifier.padding(Tokens.listPad))
}

// All tasks with one search and one filter.
@Composable
private fun AllTasks(
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    focus: Boolean,
    picks: TaskPicks,
    links: TaskLinks
) = Column(Modifier.fillMaxSize()) {
    var show by rememberSaveable { mutableStateOf(Show.Open) }
    var query by rememberSaveable { mutableStateOf("") }
    var more by rememberSaveable { mutableIntStateOf(0) }
    val choose = { to: Show ->
        show = to
        more = 0
    }
    val searching = query.isNotBlank()
    val page = remember(st.items, profile, show, query, more, now / MINUTE_MS) {
        if (searching) {
            foundTasks(st.items, profile, show, query, now)
        } else {
            taskPage(st.items, profile, TaskView.All(show), now, more)
        }
    }
    val open = { r: Row ->
        if (searching) links.found(query, r)
        links.open(r)
    }
    Row(Modifier.padding(end = Tokens.listPad), Arrangement.spacedBy(Tokens.sp2), Alignment.CenterVertically) {
        SearchField(query, { query = it }, "Find a task", Modifier.weight(1f), focus)
        ShowButton(show, choose)
    }
    TaskRows(page, TaskList(now, actions, picks, open, query), { to ->
        when (to) {
            TaskView.More -> more++
            is TaskView.All -> choose(to.show)
            else -> links.go(to)
        }
    })
}

@Composable
private fun ShowButton(show: Show, choose: (Show) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val close = { open = false }
    Button(show.label, { open = true }, size = ButtonSize.Sm)
    if (!open) return
    Sheet(close, "Show", padded = false, full = false, action = { IconBtn("close", "Close", close) }) {
        Show.entries.forEach { s ->
            ChoiceRow(s.label, checked = s == show, onClick = {
                close()
                choose(s)
            })
        }
    }
}

// What the rows of a page need: the time, what a row does, which are picked, and the words of a search to mark.
internal class TaskList(
    val now: Long,
    val actions: TaskActions,
    val picks: TaskPicks,
    val open: (Row) -> Unit,
    val mark: String = ""
) {
    // Only an open task is picked with the others.
    fun pick(r: Row): RowPick? {
        if (r.status != "open") return null
        val keys = picks.keys
        return RowPick(keys != null, keys?.contains(r.key) == true) { picks.set(togglePick(keys, r.key)) }
    }
}

@Composable
private fun TaskRows(
    page: TaskPageOf,
    list: TaskList,
    go: (TaskView) -> Unit,
    start: (@Composable () -> Unit)? = null,
    first: Boolean = false,
    last: LazyListScope.() -> Unit = {}
) {
    val picks = list.picks
    val chosen = chosenRows(page.parts.flatMap { it.rows }.filter { it.status == "open" }, picks.keys)
    KeepPicks(chosen, picks)
    Box(Modifier.fillMaxSize()) {
        // The last rows clear the bar that is there while you pick.
        val under = if (picks.keys != null) Tokens.fab + Tokens.sp16 else Tokens.sp16
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = under)) {
            page.asks?.let { ask ->
                item(key = "asks") {
                    val through = Lead(WAITING, TaskView.Old())
                    if (first) OldOnTop(ask, list.now, list.actions) { go(through.to) } else LeadRow(through, go)
                }
            }
            page.note?.let { note -> item(key = "note") { Note(note) } }
            if (start != null) item(key = "start") { start() }
            page.parts.forEach { taskPart(it, list, go) }
            items(page.folds, key = { "fold-${it.label}" }) { LeadRow(it, go) }
            last()
        }
        if (picks.keys != null) PickBar(chosen, picks, list.now, list.actions)
    }
}

@Composable
private fun Note(text: String) =
    Text(text, Modifier.padding(Tokens.listPad), style = Type.body, color = if (text == NO_TASKS) av.fg else av.fgMuted)

private fun LazyListScope.taskPart(part: TaskPart, list: TaskList, go: (TaskView) -> Unit) {
    if (part.label.isNotEmpty()) item(key = "part-${part.label}") { GroupHeading(part.label) }
    items(part.rows, key = { it.key }) { r ->
        TaskRowView(r, list.now, list.actions, part.end, list.pick(r), list.mark) { list.open(r) }
    }
    part.leads?.let { item(key = "lead-${part.label}") { LeadRow(it, go) } }
}

@Composable
internal fun LeadRow(lead: Lead, go: (TaskView) -> Unit) =
    ItemRow(lead.label, { go(lead.to) }, RowLead.Blank, trailing = { Leads() })

@Composable
private fun NotLoaded(onRetry: () -> Unit) = EmptyState(
    "Could not load the tasks",
    "What you add is kept on this phone",
    small = false
) { Button("Try again", onRetry, variant = ButtonVariant.Filled) }

// A picked row that has left the list is not picked any more.
@Composable
private fun KeepPicks(chosen: List<Row>, picks: TaskPicks) {
    val keys = picks.keys
    LaunchedEffect(chosen.size, keys?.size) {
        if (keys != null && chosen.size != keys.size) picks.set(chosen.map { it.key }.toSet())
    }
}

@Composable
private fun BoxScope.PickBar(
    chosen: List<Row>,
    picks: TaskPicks,
    now: Long,
    actions: TaskActions
) {
    var moving by remember { mutableStateOf(false) }
    if (moving) {
        MoveSheet(now, { at, said ->
            actions.reschedule(chosen, at, said)
            picks.set(null)
        }) { moving = false }
    }
    SelectionBar(
        chosen.size,
        { kind ->
            actions.bulk(chosen, kind)
            picks.set(null)
        },
        { moving = true },
        { picks.set(null) },
        Modifier.align(Alignment.BottomCenter),
        menu = chosen.singleOrNull()?.let { r ->
            {
                    close ->
                val leave = {
                    close()
                    picks.set(null)
                }
                TaskMenu(r, isLateRow(r, now), leave, actions)
            }
        }
    )
}
