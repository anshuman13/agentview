package no.pradhan.agentview.nativeapp.codex.sheets

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextDecoration
import no.pradhan.agentview.nativeapp.codex.ChangedElsewhere
import no.pradhan.agentview.nativeapp.codex.HeldField
import no.pradhan.agentview.nativeapp.codex.NOT_MINE
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.addCheck
import no.pradhan.agentview.nativeapp.codex.canMarkNotDone
import no.pradhan.agentview.nativeapp.codex.chatSessionOf
import no.pradhan.agentview.nativeapp.codex.checkItems
import no.pradhan.agentview.nativeapp.codex.closedMeta
import no.pradhan.agentview.nativeapp.codex.dueLabel
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.notDonePatch
import no.pradhan.agentview.nativeapp.codex.otherProfile
import no.pradhan.agentview.nativeapp.codex.overview.askPerson
import no.pradhan.agentview.nativeapp.codex.overview.isAsk
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.replyDrafts
import no.pradhan.agentview.nativeapp.codex.search.checkLabel
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.tasks.channelOf
import no.pradhan.agentview.nativeapp.codex.tasks.editedText
import no.pradhan.agentview.nativeapp.codex.tasks.estimateOf
import no.pradhan.agentview.nativeapp.codex.tasks.isClosed
import no.pradhan.agentview.nativeapp.codex.tasks.isLive
import no.pradhan.agentview.nativeapp.codex.tasks.isRepeat
import no.pradhan.agentview.nativeapp.codex.tasks.minutesText
import no.pradhan.agentview.nativeapp.codex.tasks.noteMarkdown
import no.pradhan.agentview.nativeapp.codex.tasks.noteOf
import no.pradhan.agentview.nativeapp.codex.tasks.repeatWords
import no.pradhan.agentview.nativeapp.codex.tasks.skipTarget
import no.pradhan.agentview.nativeapp.codex.tasks.sourceLink
import no.pradhan.agentview.nativeapp.codex.tasks.taskRing
import no.pradhan.agentview.nativeapp.codex.tasks.textToEdit
import no.pradhan.agentview.nativeapp.codex.tasks.titleEdit
import no.pradhan.agentview.nativeapp.codex.tasks.withoutEstimate
import no.pradhan.agentview.nativeapp.codex.toggleCheck
import no.pradhan.agentview.nativeapp.codex.unrollFor
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.FactRow
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.InlineField
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.MenuEntries
import no.pradhan.agentview.nativeapp.ui.MenuEntry
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.PageFrame
import no.pradhan.agentview.nativeapp.ui.RingTap
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TickRow
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberCopyText

// A task's page: the title with its ring, the note, the steps, then one row for every fact that has a value. What is
// not set is in the More menu, and what you do with the task is at the bottom.

// The task and what is typed in it. from is the title of the meeting it came from.
internal class TaskCtx(
    val row: Row,
    val draft: TaskDraft,
    val from: String?,
    val now: Long,
    val readOnly: Boolean,
    val actions: TaskActions,
    val replies: ReplyOps
)

// What leads out of the page. onClose saves first; onTidy is null while it runs.
internal class TaskMoves(
    val latest: () -> Row,
    val onClose: () -> Unit,
    val onAsk: () -> Unit,
    val onChat: () -> Unit,
    val onSource: (() -> Unit)?,
    val onChoose: (TaskChoice) -> Unit,
    val onTidy: (() -> Unit)? = null,
    val related: List<Row> = emptyList()
)

// What is being typed in place.
private enum class TaskEdit { Title, Note, Step }

private class Editing(val now: TaskEdit?, val onStart: (TaskEdit) -> Unit, val onLeave: (TaskEdit) -> Unit)

enum class TaskFact { When, Repeat, Estimate, From }

// When always shows; the other rows only with a value.
fun taskFacts(title: String, text: String, from: String?): List<TaskFact> = TaskFact.entries.filter {
    when (it) {
        TaskFact.When -> true
        TaskFact.Repeat -> isRepeat(text)
        TaskFact.Estimate -> estimateOf(title) != null
        TaskFact.From -> from != null
    }
}

// Where the task came from: the meeting, the person and the place they wrote, or the kind of link it has.
fun fromLabel(row: Row, meeting: String?): String? = when {
    meeting != null -> meeting
    row.source in PEOPLE_SOURCES && askPerson(row).isNotEmpty() -> "${askPerson(row)} · ${channelOf(row).label}"
    chatSessionOf(row.sourceUrl) != null || safeHref(row.sourceUrl) != null -> sourceLink(row).label
    else -> null
}

private val PEOPLE_SOURCES = setOf("slack", "gmail", "mail")

@Composable
internal fun TaskPage(c: TaskCtx, m: TaskMoves, reply: @Composable () -> Unit = {}) {
    var edit by remember(c.row.key) { mutableStateOf<TaskEdit?>(null) }
    // A field that goes away also loses its focus, so only the one that is still open closes the edit.
    val e = Editing(edit, { if (!c.readOnly) edit = it }, { if (edit == it) edit = null })
    PageFrame(m.onClose, menu = { close -> TaskMore(c, m, close) }, buttons = { TaskButtons(c, m) }) {
        TaskHead(c, m, e)
        TaskNote(c, e)
        TaskSteps(c, e)
        ClosedFact(c.row)
        reply()
        TaskFacts(c, m)
    }
}

@Composable
private fun ColumnScope.TaskHead(c: TaskCtx, m: TaskMoves, e: Editing) {
    val row = c.row
    val title = c.draft.title
    val closed = isClosed(row)
    Row(Modifier.fillMaxWidth()) {
        RingTap(
            taskRing(row),
            onTap = ringAction(c, m),
            label = checkLabel(row, closed, picking = false, selected = false),
            style = Type.title
        )
        val place = Modifier.weight(1f).padding(end = Tokens.listPad)
        if (e.now == TaskEdit.Title) {
            TitleField(title, place.padding(vertical = Tokens.sp4)) { e.onLeave(TaskEdit.Title) }
        } else {
            Text(
                withoutEstimate(title.typed.ifBlank { shownTitle(row) }),
                place.heightIn(min = Tokens.touch)
                    .clickable(enabled = !c.readOnly, onClickLabel = "Edit title") { e.onStart(TaskEdit.Title) }
                    .padding(vertical = Tokens.sp4).semantics { heading() },
                style = Type.title,
                color = if (closed) av.fgMuted else av.fg,
                textDecoration = if (closed) TextDecoration.LineThrough else null
            )
        }
    }
    ChangedElsewhere(title, UnderTitle)
}

// Text and buttons under the title start where it starts.
private val UnderTitle = Modifier.fillMaxWidth().padding(start = Tokens.ringText, end = Tokens.listPad)

// A tap on the ring closes an open task as Done does, and opens a closed one again.
private fun ringAction(c: TaskCtx, m: TaskMoves): (() -> Unit)? = when {
    isLive(c.row) -> {
        { finish(c, m) }
    }
    isClosed(c.row) -> {
        { reopen(c) }
    }
    else -> null
}

private fun finish(c: TaskCtx, m: TaskMoves) {
    m.onClose()
    c.actions.done(m.latest())
}

private fun reopen(c: TaskCtx) = if (c.row.status == "dismissed") c.actions.restore(c.row) else c.actions.reopen(c.row)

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
    when {
        e.now == TaskEdit.Note -> TypedField(
            textToEdit(text.typed),
            { text.type(editedText(text.typed, it)) },
            "Note",
            UnderTitle.heightIn(min = Tokens.touch),
            onLeave = { e.onLeave(TaskEdit.Note) }
        )
        note.isNotEmpty() -> Markdown(
            noteMarkdown(note),
            UnderTitle.clickable(enabled = !c.readOnly, onClickLabel = "Edit note") { e.onStart(TaskEdit.Note) }
                .padding(bottom = Tokens.sp6),
            muted = true
        )
        e.now != null -> MoreRow("+ Note", { e.onStart(TaskEdit.Note) })
    }
    ChangedElsewhere(text, UnderTitle)
}

// The steps to tick. While the note is typed its lines hold them, so they are not shown twice.
@Composable
private fun ColumnScope.TaskSteps(c: TaskCtx, e: Editing) {
    val text = c.draft.text
    if (e.now != TaskEdit.Note) {
        checkItems(text.typed).forEachIndexed { i, step ->
            TickRow(
                step.label,
                step.done,
                { text.type(toggleCheck(text.typed, i)) },
                Modifier.padding(start = Tokens.ringText - Tokens.listPad)
            )
        }
    }
    when (e.now) {
        TaskEdit.Step -> StepField(text) { e.onLeave(TaskEdit.Step) }
        TaskEdit.Title -> MoreRow("+ Step", { e.onStart(TaskEdit.Step) })
        else -> {}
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
    TypedField(
        label,
        { label = it.replace('\n', ' ') },
        "Step",
        UnderTitle.padding(vertical = Tokens.sp6),
        onDone = { if (label.isBlank()) focus.clearFocus() else add() },
        onLeave = {
            add()
            onLeave()
        }
    )
}

// Why the hub's done check closed the task, or thinks it may be done. A tap opens the evidence.
@Composable
private fun ClosedFact(row: Row) {
    val uri = LocalUriHandler.current
    val closed = closedMeta(row) ?: return
    val open = closed.url?.let { url ->
        Modifier.heightIn(min = Tokens.touch).clickable(onClickLabel = "Evidence") { uri.openUri(url) }
    }
    Text(
        closed.text,
        UnderTitle.then(open ?: Modifier).padding(vertical = Tokens.sp4),
        style = Type.subheadline,
        color = if (open == null) av.fgMuted else av.link,
        textDecoration = if (open == null) null else TextDecoration.Underline
    )
}

@Composable
private fun ColumnScope.TaskFacts(c: TaskCtx, m: TaskMoves) {
    val title = c.draft.title.typed
    val text = c.draft.text.typed
    val from = fromLabel(c.row, c.from)
    taskFacts(title, text, from).forEach { fact ->
        Hairline()
        when (fact) {
            TaskFact.When -> FactRow("When", dueLabel(c.row.at, c.now)) { m.onChoose(TaskChoice.When) }
            TaskFact.Repeat -> FactRow("Repeat", repeatWords(text)) { m.onChoose(TaskChoice.Repeat) }
            TaskFact.Estimate -> FactRow("Estimate", minutesText(estimateOf(title) ?: 0)) {
                m.onChoose(TaskChoice.Estimate)
            }
            TaskFact.From -> FactRow("From", from.orEmpty(), leads = m.onSource != null, onClick = m.onSource)
        }
    }
}

// Ask agent is the longest of the three labels, so it takes a little more than a third.
private const val ASK_SHARE = 1.25f

@Composable
private fun RowScope.TaskButtons(c: TaskCtx, m: TaskMoves) {
    val live = isLive(c.row)
    if (live) Button("Later", { m.onChoose(TaskChoice.Later) }, Modifier.weight(1f))
    Button("Ask agent", m.onAsk, Modifier.weight(ASK_SHARE))
    val (label, act) = when {
        live -> "Done" to { finish(c, m) }
        c.row.status == "note" -> "Make task" to {
            m.onClose()
            c.actions.toTask(m.latest())
        }
        c.row.status == "dismissed" -> "Restore" to { reopen(c) }
        c.row.status == "done" -> "Not done" to { reopen(c) }
        else -> return
    }
    // One filled button per page: with a drafted reply that is Send.
    val filled = live && replyDrafts(c.row).isEmpty()
    Button(label, act, Modifier.weight(1f), if (filled) ButtonVariant.Filled else ButtonVariant.Outlined)
}

// What is decided less often, what is not set, and what moves the task away.
@Composable
private fun ColumnScope.TaskMore(c: TaskCtx, m: TaskMoves, close: () -> Unit) {
    val copyText = rememberCopyText()
    val other = otherProfile(c.row.profile)
    val entries = ownerEntries(c, m) + MenuEntry("Start a chat…", "comment", run = m.onChat) +
        (if (c.row.status == "open" && !c.readOnly) unsetEntries(c, m) else emptyList()) +
        draftEntries(c) { copyText(it, "Draft") } +
        listOfNotNull(
            if (m.related.isEmpty()) null else MenuEntry("Related", "link") { m.onChoose(TaskChoice.Related) },
            MenuEntry("Move to ${profileLabel(other)}", "arrow-swap") {
                c.draft.save()
                c.actions.move(c.row, other)
            },
            MenuEntry("Delete", "trash", danger = true) {
                m.onClose()
                c.actions.delete(m.latest())
            }
        )
    MenuEntries(entries, close)
}

private fun unsetEntries(c: TaskCtx, m: TaskMoves): List<MenuEntry> {
    val skip = if (c.row.at == null) null else skipTarget(c.row, c.now)
    return listOfNotNull(
        MenuEntry("Repeat", "sync") { m.onChoose(TaskChoice.Repeat) }.takeUnless { isRepeat(c.draft.text.typed) },
        MenuEntry("Estimate", "watch") { m.onChoose(TaskChoice.Estimate) }
            .takeIf { estimateOf(c.draft.title.typed) == null },
        skip?.let { to ->
            MenuEntry("Skip to ${whenText(to, c.now, true)}", "debug-step-over") {
                val patch = mapOf("at" to to) + unrollFor(to, c.now)
                c.actions.change(c.row, patch, "Skipped · next ${whenText(to, c.now)}")
            }
        },
        MenuEntry(if (m.onTidy == null) "Tidying…" else "Tidy", "wand", enabled = m.onTidy != null) {
            m.onTidy?.invoke()
        }
    )
}

// Whether the task is yours, and whether the done check was right about it.
private fun ownerEntries(c: TaskCtx, m: TaskMoves): List<MenuEntry> {
    val row = c.row
    val asked = row.status == "suggested" || row.status == "unassigned"
    val mine = MenuEntry("Mine", "check") {
        m.onClose()
        c.actions.accept(m.latest())
    }
    val notMine = MenuEntry("Not mine", "circle-slash") {
        m.onClose()
        c.actions.dismiss(m.latest(), NOT_MINE)
    }
    val notDone = MenuEntry("Not done", "discard") {
        c.draft.save()
        c.actions.notDone(m.latest())
        c.draft.text.rewritten { notDonePatch(null, it)["text"] as String }
    }
    return listOfNotNull(
        mine.takeIf { asked },
        notMine.takeIf { asked || isAsk(row) },
        notDone.takeIf { canMarkNotDone(row) }
    )
}

private fun draftEntries(c: TaskCtx, onCopy: (String) -> Unit): List<MenuEntry> {
    val draft = c.row.draft?.takeIf { it.isNotBlank() } ?: return emptyList()
    // Skipping tells the Slack scan why; a mail has no such record.
    val skips = c.row.source == "slack" && replyDrafts(c.row).isNotEmpty() && !c.readOnly
    return listOfNotNull(
        MenuEntry("Copy draft", "copy") { onCopy(draft) },
        if (skips) MenuEntry("Skip reply", "circle-slash") { c.replies.skip(c.row) } else null
    )
}
