package no.pradhan.agentview.nativeapp.codex.board

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableIntState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.CARD_ROUTE
import no.pradhan.agentview.nativeapp.app.NEW_CARD
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.ChangedElsewhere
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.HeldField
import no.pradhan.agentview.nativeapp.codex.rememberHeld
import no.pradhan.agentview.nativeapp.ui.CloseHeader
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.codex.Row as ItemRow

// How long typed text waits for the next key before it is saved.
internal const val SAVE_AFTER_MS = 700L

// What a sketch from the list does: it goes under the caret, or takes the place of another.
internal class Linking(val instead: SketchKey? = null)

// The description of a task with what is open over it. card is null for a new one.
internal class TaskWork(
    val hub: Hub,
    val api: BoardApi,
    val text: TaskText,
    val sketches: TaskSketches,
    val card: String?,
    uploads: MutableIntState = mutableIntStateOf(0),
    private val keep: () -> Unit
) {
    val readOnly = hub.readOnly
    var linking by mutableStateOf<Linking?>(null)
    var larger by mutableStateOf<SketchKey?>(null)
    var adding by uploads
    val first = FirstSketch()

    // The page was closed while the server had something to answer.
    var left = false

    fun link(l: LinkableSketch) {
        val instead = linking?.instead
        linking = null
        larger = null
        sketches.link(l)
        val line = sketchLine(l.name, l.slug, l.screen)
        if (instead == null) text.insert(line) else text.swap(instead, line)
        keep()
    }

    fun add(line: String) {
        text.insert(line)
        keep()
    }

    fun save() = keep()

    fun remove(link: Int) {
        larger = null
        text.remove(link)
        keep()
    }
}

// A task of the Board, or the one that is being written, on a page of its own. onOpen opens the task
// that Draw one made in its place, onSubtask one over it.
@Composable
internal fun CardScreen(
    hub: Hub,
    st: CodexState,
    route: String,
    onBack: () -> Unit,
    onOpen: (ItemRow) -> Unit,
    onSubtask: (ItemRow) -> Unit
) {
    val api = remember(hub) { BoardApi(hub.api) }
    val act = remember(hub) { BoardActions(hub.codex, hub::notify) }
    val rows = hub.board.rows(st.items)
    if (route == NEW_CARD) return NewTaskPage(hub, api, act, rows.projects, onBack, onOpen)
    val key = route.removePrefix(CARD_ROUTE)
    val card = rows.all.firstOrNull { it.key == key }
    if (card != null) return TaskPage(hub, api, act, card, rows, onBack, onSubtask)
    Column(Modifier.fillMaxSize()) {
        PageHeader("Task", onBack)
        EmptyState("This task is gone", small = false)
    }
}

@Composable
private fun SaveWhileTyping(field: HeldField) = LaunchedEffect(field) {
    snapshotFlow { field.typed }.drop(1).collectLatest {
        delay(SAVE_AFTER_MS)
        field.save()
    }
}

@Composable
private fun TaskPage(
    hub: Hub,
    api: BoardApi,
    act: BoardActions,
    card: ItemRow,
    rows: BoardRows,
    onBack: () -> Unit,
    onSubtask: (ItemRow) -> Unit
) {
    val title = rememberHeld(hub, card, "title")
    val text = rememberHeld(hub, card, "text")
    SaveWhileTyping(title)
    SaveWhileTyping(text)
    val latest by rememberUpdatedState(card)
    val project by rememberUpdatedState(rows.projectOf(card))
    val work = remember(card.key) {
        val sketches = TaskSketches(api, { hub.codex.current(latest) }, { project })
        TaskWork(hub, api, TaskText({ text.typed }, text::type), sketches, card.id) {
            title.save()
            text.save()
        }
    }
    DisposableEffect(work) { onDispose { work.left = true } }
    LaunchedEffect(work) {
        val asked = hub.board.takeDraw(card.id) ?: return@LaunchedEffect
        work.first.text = asked
        work.drawFirst()
    }
    val parent = rows.parentOf(card)
    TaskOver(work, work::drawFirst) {
        val delete = {
            act.remove(card)
            onBack()
        }
        val menu: @Composable (() -> Unit) -> Unit = { close -> DeleteItem(close, delete) }
        ItemHeader(onBack, menu.takeUnless { hub.readOnly })
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = Tokens.sp20)) {
            Column(Modifier.padding(horizontal = Tokens.listPad)) {
                val body = remember { FocusRequester() }
                TitleField(title.typed, title::type, hub.readOnly, onNext = { body.requestFocus() })
                ChangedElsewhere(title)
                val column = card.column ?: Column.Unrefined
                val onMove = { to: Column -> act.move(card, to) }
                val onProject = { to: String? -> act.toProject(card, to) }
                // A subtask goes with the project of its task.
                val own = if (parent == null) {
                    Choice(project, onProject.takeUnless { hub.readOnly })
                } else {
                    Choice<String?>(null, null)
                }
                TaskChips(
                    Choice(column, onMove.takeUnless { hub.readOnly }),
                    own,
                    rows.projects,
                    Modifier.padding(top = Tokens.sp2, bottom = Tokens.sp6)
                )
                TaskBody(work, body)
                ChangedElsewhere(text)
                // A task with a sketch has the rest in the sketch's own menu.
                if (!hub.readOnly && work.text.sketches.isEmpty()) AddRow(work)
            }
            if (parent == null) Subtasks(hub, card, rows, act, onSubtask)
        }
    }
}

// The row of buttons over a task or a project, whose title is on the page itself.
@Composable
internal fun ItemHeader(onBack: () -> Unit, menu: (@Composable (close: () -> Unit) -> Unit)?) = Row(
    Modifier.fillMaxWidth().heightIn(min = Tokens.tabbarH).padding(horizontal = Tokens.sp2),
    verticalAlignment = Alignment.CenterVertically
) {
    IconBtn("arrow-left", "Back", onBack, tint = av.fg)
    Box(Modifier.weight(1f))
    if (menu != null) MoreButton(icon = "ellipsis") { close -> menu(close) }
}

@Composable
internal fun DeleteItem(close: () -> Unit, onDelete: () -> Unit) = MenuItem("Delete", "trash", {
    close()
    onDelete()
}, danger = true)

// The same page, empty. What sets the task and Create task stay at the bottom, also over the keyboard.
@Composable
private fun NewTaskPage(
    hub: Hub,
    api: BoardApi,
    act: BoardActions,
    projects: List<String>,
    onBack: () -> Unit,
    onOpen: (ItemRow) -> Unit
) {
    val task = hub.board.new
    val work = remember(task) {
        val sketches = TaskSketches(api, { null }, { task.project })
        TaskWork(hub, api, TaskText({ task.text }, task::text), sketches, null, task.uploads) {}
    }
    val make = {
        val column = task.column
        val profile = hub.codexFilter.value.takeIf { it != "all" } ?: "work"
        act.add(task, profile)?.also {
            task.clear()
            hub.board.open(column)
            hub.board.lists.getValue(column).requestScrollToItem(0)
        }
    }
    val create = { if (make() != null) onBack() }
    // The task's own chat draws, so the task is made first.
    val draw: () -> Unit = {
        val asked = work.first.text.trim()
        work.first.refused = task.waitsFor
        if (task.waitsFor == null) {
            make()?.let { row ->
                hub.board.drawIn(row.id, asked)
                onOpen(row)
            }
        }
    }
    TaskOver(work, draw) {
        CloseHeader("New task", onBack, title = true)
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState())
                .padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp8),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            val body = remember { FocusRequester() }
            TitleField(task.title, task::title, readOnly = false, onNext = { body.requestFocus() }, focus = true)
            TaskBody(work, body)
        }
        NewTaskFoot(work, task, projects, create)
    }
}

// Reads a sketch again when the server says that its next version began, ended or failed, and all of them when the
// connection is back, since what was said meanwhile is lost.
@Composable
private fun HearDrawings(work: TaskWork) {
    LaunchedEffect(work) {
        work.hub.sketchDrawn.collect { m ->
            val key = SketchKey(m.slug, m.screen)
            if (m.card == work.card && key in work.text.sketches) launch { work.sketches.read(key) }
        }
    }
    LaunchedEffect(work) {
        work.hub.connected.drop(1).filter { it }.collect { work.text.sketches.forEach { work.sketches.read(it) } }
    }
}

// The page with what opens over it: one sketch at its full size, the list a sketch is linked from, or the line for a
// new one, which onDraw has drawn.
@Composable
private fun TaskOver(work: TaskWork, onDraw: () -> Unit, page: @Composable ColumnScope.() -> Unit) {
    HearDrawings(work)
    work.text.sketches.forEach { key ->
        val tries = work.sketches[key].tries
        WhileStarted(work, key, tries) { work.sketches.follow(key) }
    }
    if (work.text.asksScreens) {
        LaunchedEffect(work) {
            work.sketches.designs().onSuccess { all ->
                work.text.screens = all.map { DrawnScreen(it.slug, it.screen, it.name) }
            }
        }
    }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize(), content = page)
        // It may have been taken out of the text on another device.
        val larger = work.larger?.takeIf { it in work.text.sketches }
        if (larger != null) {
            BackHandler { work.larger = null }
            LargerSketch(work, larger)
        }
    }
    if (work.linking != null) LinkSheet(work) { work.linking = null }
    if (work.first.open) DrawSheet(work.first, onDraw)
}
