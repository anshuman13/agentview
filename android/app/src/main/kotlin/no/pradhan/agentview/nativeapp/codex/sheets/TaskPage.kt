package no.pradhan.agentview.nativeapp.codex.sheets

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import no.pradhan.agentview.nativeapp.codex.ChangedElsewhere
import no.pradhan.agentview.nativeapp.codex.HeldField
import no.pradhan.agentview.nativeapp.codex.NOT_MINE
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.addCheck
import no.pradhan.agentview.nativeapp.codex.checkItems
import no.pradhan.agentview.nativeapp.codex.overview.asked
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.tasks.editedText
import no.pradhan.agentview.nativeapp.codex.tasks.estimateOf
import no.pradhan.agentview.nativeapp.codex.tasks.firstDue
import no.pradhan.agentview.nativeapp.codex.tasks.fromLabel
import no.pradhan.agentview.nativeapp.codex.tasks.isClosed
import no.pradhan.agentview.nativeapp.codex.tasks.isRepeat
import no.pradhan.agentview.nativeapp.codex.tasks.lengthWords
import no.pradhan.agentview.nativeapp.codex.tasks.longDate
import no.pradhan.agentview.nativeapp.codex.tasks.noteMarkdown
import no.pradhan.agentview.nativeapp.codex.tasks.noteOf
import no.pradhan.agentview.nativeapp.codex.tasks.repeatWords
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.codex.tasks.textToEdit
import no.pradhan.agentview.nativeapp.codex.tasks.titleEdit
import no.pradhan.agentview.nativeapp.codex.tasks.trailOf
import no.pradhan.agentview.nativeapp.codex.tasks.waitsForAnswer
import no.pradhan.agentview.nativeapp.codex.tasks.whenWords
import no.pradhan.agentview.nativeapp.codex.tasks.withoutEstimate
import no.pradhan.agentview.nativeapp.codex.toggleCheck
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Divider
import no.pradhan.agentview.nativeapp.ui.FactRow
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.InlineField
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.PageFrame
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.RingTap
import no.pradhan.agentview.nativeapp.ui.SnackHost
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TickRow
import no.pradhan.agentview.nativeapp.ui.ToastState
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// A task's page: the title, what was asked or why it is closed (TaskAsk.kt), the note, the steps, then one row for
// every fact that has a value. Move and Done are at the bottom, the rest is in the menu (TaskChoices.kt).

// The task and what is typed in it. latest is the row as it is saved.
internal class TaskCtx(
    val row: Row,
    val latest: () -> Row,
    val draft: TaskDraft,
    val answer: Answering,
    val now: Long,
    val readOnly: Boolean,
    val actions: TaskActions
) {
    // Changes one text at once, with Undo, and what is typed in its field with it.
    fun rewrite(field: HeldField, column: String, said: String, edit: (String) -> String) {
        draft.save()
        val text = latest().str(column).orEmpty()
        if (edit(text) == text) return
        actions.change(latest(), mapOf(column to edit(text)), said)
        field.rewritten(edit)
    }
}

// What leads out of the page. onClose saves first. meeting is the title of the one it came from.
internal class TaskMoves(
    val onClose: () -> Unit,
    val onGive: () -> Unit,
    val meeting: String?,
    val onSource: (() -> Unit)?
)

internal enum class TaskChoice { Menu, Move, Length, Repeat }

// What is being typed in place.
internal enum class TaskEdit { Title, Note, Step }

private class Editing(val now: TaskEdit?, val onStart: (TaskEdit) -> Unit, val onLeave: (TaskEdit) -> Unit)

@Composable
internal fun TaskPage(c: TaskCtx, m: TaskMoves, snack: ToastState) {
    var edit by remember(c.row.key) { mutableStateOf<TaskEdit?>(null) }
    var choosing by remember(c.row.key) { mutableStateOf<TaskChoice?>(null) }
    var moved by remember(c.row.key) { mutableStateOf(false) }
    // A field that goes away also loses its focus, so only the one that is still open closes the edit.
    val e = Editing(edit, { if (!c.readOnly) edit = it }, { if (edit == it) edit = null })
    if (moved && firstDue(c.row) != null) return MovedPage(c) { moved = false }
    val sending = c.answer.edit.sending != null
    val menu = @Composable { IconBtn("kebab-vertical", "More", { choosing = TaskChoice.Menu }) }
    val buttons: @Composable RowScope.() -> Unit = { TaskButtons(c, m) { choosing = TaskChoice.Move } }
    Box {
        PageFrame(
            m.onClose,
            back = true,
            end = menu.takeIf { !sending && !isClosed(c.row) } ?: {},
            buttons = buttons.takeIf { !sending }
        ) {
            TaskHead(c, e)
            Verdict(c)
            TaskNote(c, e)
            Answer(c)
            TaskSteps(c, e)
            TaskFacts(c, m, { choosing = it }) { moved = true }
        }
        val above = if (sending) Tokens.sp6 else Tokens.touch + Tokens.sp6 * 2
        SnackHost(snack, Modifier.align(Alignment.BottomCenter).padding(bottom = above))
    }
    choosing?.let { choice ->
        TaskChoices(choice, c, m, { choosing = it }) { e.onStart(TaskEdit.Step) }
    }
}

// How the task came to the day it is on.
@Composable
private fun MovedPage(c: TaskCtx, onBack: () -> Unit) {
    BackHandler(onBack = onBack)
    val trail = trailOf(c.row, taskTitle(c.row), c.now)
    PageFrame(onBack, back = true) {
        // Undo of the last move leaves nothing to show.
        if (trail == null) return@PageFrame
        Text(trail.heading, InPage.semantics { heading() }, style = Type.title, color = av.fg)
        Text(trail.says, InPage.padding(vertical = Tokens.sp4), style = Type.body, color = av.fgMuted)
        trail.rows.forEach { (day, what) ->
            Row(InPage.padding(vertical = Tokens.sp4)) {
                Text(day, Modifier.width(Tokens.rowStateW), style = Type.body, color = av.fgMuted)
                Text(what, Modifier.weight(1f), style = Type.body, color = av.fg)
            }
        }
    }
}

internal val InPage = Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad)

@Composable
private fun ColumnScope.TaskHead(c: TaskCtx, e: Editing) {
    val title = c.draft.title
    if (e.now == TaskEdit.Title) {
        TitleField(title, InPage.padding(vertical = Tokens.sp4)) { e.onLeave(TaskEdit.Title) }
    } else {
        Text(
            withoutEstimate(title.typed.ifBlank { shownTitle(c.row) }),
            Modifier.fillMaxWidth().heightIn(min = Tokens.touch)
                .clickable(enabled = !c.readOnly, onClickLabel = "Edit title") { e.onStart(TaskEdit.Title) }
                .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4).semantics { heading() },
            style = Type.title,
            color = av.fg
        )
    }
    ChangedElsewhere(title, InPage)
}

@Composable
private fun TitleField(title: HeldField, modifier: Modifier = Modifier, onLeave: () -> Unit) {
    var typed by remember { mutableStateOf(titleEdit(title.typed)) }
    val shown = typed.follow(title.typed)
    val focus = LocalFocusManager.current
    TypedField(
        shown.text,
        {
            typed = shown.copy(text = it.replace('\n', ' '))
            title.type(typed.title)
        },
        "Title",
        modifier,
        Type.title,
        onDone = { focus.clearFocus() },
        onLeave = onLeave
    )
}

// A field that takes the focus when it opens and reports when it loses it. With onDone the keyboard has Done.
@Composable
private fun TypedField(
    value: String,
    onType: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    style: TextStyle = Type.body,
    onDone: (() -> Unit)? = null,
    onLeave: () -> Unit
) {
    val focus = remember { FocusRequester() }
    var had by remember { mutableStateOf(false) }
    LaunchedEffect(focus) { focus.requestFocus() }
    InlineField(
        value,
        onType,
        modifier.focusRequester(focus).onFocusChanged {
            if (had && !it.isFocused) onLeave()
            had = it.isFocused
        },
        placeholder = placeholder,
        style = style,
        keyboardOptions = if (onDone == null) KeyboardOptions.Default else KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { onDone?.invoke() })
    )
}

@Composable
private fun ColumnScope.TaskNote(c: TaskCtx, e: Editing) {
    val text = c.draft.text
    val note = noteOf(text.typed)
    val write = Modifier.fillMaxWidth()
        .clickable(enabled = !c.readOnly, onClickLabel = "Edit note") { e.onStart(TaskEdit.Note) }
    val shown = noteMarkdown(note)
    when {
        e.now == TaskEdit.Note -> TypedField(
            textToEdit(text.typed),
            { text.type(editedText(text.typed, it)) },
            "Note",
            InPage.heightIn(min = Tokens.touch),
            onLeave = { e.onLeave(TaskEdit.Note) }
        )
        // What a person wrote stands as they said it.
        note.isNotEmpty() -> Markdown(
            if (asked(c.row)) "“$shown”" else shown,
            write.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
        )
        !isClosed(c.row) -> Text(
            "Add a note",
            write.heightIn(min = Tokens.touch).padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
            style = Type.body,
            color = av.fgMuted
        )
    }
    ChangedElsewhere(text, InPage)
}

@Composable
private fun Line() = Divider(Modifier.padding(horizontal = Tokens.listPad))

// The steps to tick. While the note is typed its lines hold them, so they are not shown twice.
@Composable
private fun ColumnScope.TaskSteps(c: TaskCtx, e: Editing) {
    val text = c.draft.text
    if (e.now != TaskEdit.Note) {
        checkItems(text.typed).forEachIndexed { i, step ->
            TickRow(step.label, step.done, { text.type(toggleCheck(text.typed, i)) })
            Line()
        }
    }
    if (e.now == TaskEdit.Step) {
        StepField(text) { e.onLeave(TaskEdit.Step) }
        Line()
    }
}

// Done on the keyboard adds the step and stays for the next one; an empty one closes the field.
@Composable
private fun StepField(text: HeldField, onLeave: () -> Unit) {
    var label by remember { mutableStateOf("") }
    val focus = LocalFocusManager.current
    val add = {
        text.type(addCheck(text.typed, label))
        label = ""
    }
    Row(Modifier.fillMaxWidth()) {
        RingTap(RingState.Task, top = Tokens.sp6)
        TypedField(
            label,
            { label = it.replace('\n', ' ') },
            "Step",
            Modifier.weight(1f).padding(top = Tokens.sp6, end = Tokens.listPad, bottom = Tokens.sp6),
            onDone = { if (label.isBlank()) focus.clearFocus() else add() },
            onLeave = {
                add()
                onLeave()
            }
        )
    }
}

// When always shows while the task is not closed; the other rows only with a value.
@Composable
private fun ColumnScope.TaskFacts(c: TaskCtx, m: TaskMoves, onChoose: (TaskChoice) -> Unit, onTrail: () -> Unit) {
    Spacer(Modifier.height(Tokens.sp10))
    if (!isClosed(c.row)) {
        val text = c.draft.text.typed
        Line()
        FactRow("When", whenWords(c.row.at, c.now)) { onChoose(TaskChoice.Move) }
        firstDue(c.row)?.let {
            Line()
            FactRow("First due", longDate(it, c.now), leads = true, onClick = onTrail)
        }
        estimateOf(c.draft.title.typed)?.let {
            Line()
            FactRow("Takes", lengthWords(it)) { onChoose(TaskChoice.Length) }
        }
        if (isRepeat(text)) {
            Line()
            FactRow("Repeats", repeatWords(text)) { onChoose(TaskChoice.Repeat) }
        }
    }
    fromLabel(c.row, m.meeting)?.let {
        Line()
        FactRow("From", it, leads = m.onSource != null, onClick = m.onSource)
    }
}

@Composable
private fun RowScope.TaskButtons(c: TaskCtx, m: TaskMoves, onMove: () -> Unit) {
    val row = c.row
    val place = Modifier.weight(1f)

    @Composable
    fun other(label: String, run: () -> Unit) = Button(label, run, place, ButtonVariant.Raised)

    @Composable
    fun filled(label: String, enabled: Boolean = true, run: () -> Unit) =
        Button(label, run, place, ButtonVariant.Filled, enabled = enabled)
    when {
        isClosed(row) -> other("Not done") { c.actions.reopen(c.latest()) }
        answersIt(row) -> {
            other("Move", onMove)
            filled("Send", c.answer.edit.text(row).isNotBlank()) { c.answer.send(row, c.actions) }
        }
        toConfirm(row) -> {
            other("Not mine") { notMine(c, m) }
            filled("Add") { c.actions.accept(c.latest()) }
        }
        row.status == "note" -> filled("Make it a task") { c.actions.toTask(c.latest()) }
        else -> {
            other("Move", onMove)
            filled("Done") { finish(c, m) }
        }
    }
}

// Mordin found it and you have not said yet that it is yours.
internal fun toConfirm(row: Row) = (row.status == "suggested" && !waitsForAnswer(row)) || row.status == "unassigned"

internal fun finish(c: TaskCtx, m: TaskMoves) {
    m.onClose()
    c.actions.done(c.latest())
}

internal fun notMine(c: TaskCtx, m: TaskMoves) {
    m.onClose()
    c.actions.dismiss(c.latest(), NOT_MINE)
}
