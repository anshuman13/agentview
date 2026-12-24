package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.newChat
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.InlineField
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.ROW_TITLE_LINES
import no.pradhan.agentview.nativeapp.ui.StageMark
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.aboveSnacks
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.codex.Row as ItemRow

// What the project is for. It is saved after a pause in the typing and when the page closes, and follows another device
// while nothing is typed.
@Composable
private fun Summary(stored: String, readOnly: Boolean, onSave: (String) -> Unit) {
    var typed by remember { mutableStateOf(stored) }
    var seen by remember { mutableStateOf(stored) }
    val save by rememberUpdatedState { if (typed.trim() != seen.trim()) onSave(typed) }
    LaunchedEffect(stored) {
        if (typed == seen) typed = stored
        seen = stored
    }
    LaunchedEffect(typed) {
        delay(SAVE_AFTER_MS)
        save()
    }
    DisposableEffect(Unit) { onDispose { save() } }
    val place = Modifier.fillMaxWidth().padding(top = Tokens.sp2)
    if (readOnly) {
        if (stored.isNotEmpty()) Text(stored, place, style = Type.body, color = av.fgMuted)
        return
    }
    InlineField(
        typed,
        { typed = it },
        place,
        placeholder = "What it is for",
        style = Type.body.copy(color = av.fgMuted),
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences)
    )
}

// A task with its status at the end, which opens the statuses, and how far its subtasks are.
@Composable
private fun ProjectTask(card: ItemRow, under: List<ItemRow>, onMove: (() -> Unit)?, onOpen: () -> Unit) = Row(
    Modifier.fillMaxWidth().heightIn(min = Tokens.rowOne),
    verticalAlignment = Alignment.CenterVertically
) {
    Box(
        Modifier.weight(1f).heightIn(min = Tokens.rowOne)
            .clickable(role = Role.Button, onClickLabel = "Open", onClick = onOpen)
            .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        contentAlignment = Alignment.CenterStart
    ) {
        Text(
            card.title?.ifBlank { null } ?: "Untitled",
            style = Type.body,
            color = av.fg,
            maxLines = ROW_TITLE_LINES,
            overflow = TextOverflow.Ellipsis
        )
    }
    val column = card.column ?: Column.Unrefined
    val tap = if (onMove == null) {
        Modifier
    } else {
        Modifier.clickable(role = Role.Button, onClickLabel = "Change status", onClick = onMove)
    }
    Box(tap.heightIn(min = Tokens.rowOne).padding(end = Tokens.listPad), contentAlignment = Alignment.CenterStart) {
        StatusCell(if (under.isEmpty()) null else progressOf(under).percent) {
            StageMark(column.stage, desc = column.label)
        }
    }
}

// One project: its name, what it is for, its tasks and Build, which writes the prompt in a new chat and leaves sending
// it to you.
@Composable
internal fun ProjectPage(hub: Hub, st: CodexState, name: String, to: ProjectLinks) {
    val act = remember(hub) { ProjectActions(hub.codex, hub::notify) }
    val cards = remember(hub) { BoardActions(hub.codex, hub::notify) }
    val rows = hub.board.rows(st.items)
    val project = rows.list.firstOrNull { it.name == name }
    if (project == null) {
        Column(Modifier.fillMaxSize()) {
            PageHeader("Project", to.back)
            EmptyState("This project is gone", small = false)
        }
        return
    }
    var renaming by remember { mutableStateOf(false) }
    var moving by remember { mutableStateOf<String?>(null) }
    val tasks = rows.tasksOf(name)
    val menu: @Composable (() -> Unit) -> Unit = { close ->
        MenuItem("Rename", "edit", {
            close()
            renaming = true
        })
        DeleteItem(close) {
            to.back()
            act.remove(name)
        }
    }
    Column(Modifier.fillMaxSize()) {
        ItemHeader(to.back, menu.takeUnless { hub.readOnly })
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = Tokens.sp12)) {
            Column(Modifier.padding(horizontal = Tokens.listPad)) {
                Text(name, Modifier.semantics { heading() }, style = Type.title, color = av.fgStrong)
                Summary(rows.rowOf(project)?.text.orEmpty(), hub.readOnly) { act.summary(name, it) }
            }
            val add = { to.add(name) }
            ListHead("Tasks", "New task", add.takeUnless { hub.readOnly })
            tasks.forEach { card ->
                val move = { moving = card.key }
                ProjectTask(card, rows.subtasks(card), move.takeUnless { hub.readOnly }) { to.open(card) }
            }
        }
        if (!hub.readOnly) {
            Box(
                Modifier.aboveSnacks(hub.shell.snackFloor)
                    .padding(start = Tokens.listPad, top = Tokens.sp4, end = Tokens.listPad, bottom = Tokens.sp8)
            ) {
                Button(
                    "Build",
                    { hub.newChat(draft = buildText(name, tasks)) },
                    Modifier.fillMaxWidth(),
                    ButtonVariant.Filled,
                    ButtonSize.Lg,
                    enabled = tasks.any { it.column != Column.Done }
                )
            }
        }
    }
    if (renaming) RenameDialog(name, act, { renaming = false }, to.renamed)
    tasks.firstOrNull { it.key == moving }?.let { card ->
        StatusSheet(card.column, { cards.move(card, it) }) { moving = null }
    }
}
