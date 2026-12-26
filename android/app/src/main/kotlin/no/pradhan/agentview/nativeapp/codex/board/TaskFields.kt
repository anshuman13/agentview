package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import no.pradhan.agentview.nativeapp.chat.composer.Attach
import no.pradhan.agentview.nativeapp.chat.composer.KeyboardImages
import no.pradhan.agentview.nativeapp.chat.composer.rememberAttach
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import io.github.anshuman13.tilework.Divider
import io.github.anshuman13.tilework.IconBtn
import no.pradhan.agentview.nativeapp.ui.InlineField
import no.pradhan.agentview.nativeapp.ui.ProjectMark
import no.pradhan.agentview.nativeapp.ui.Stage
import no.pradhan.agentview.nativeapp.ui.StageMark
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TextDialog
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import io.github.anshuman13.tilework.aboveSnacks
import no.pradhan.agentview.nativeapp.ui.av

// The title, as many lines as it needs. Next on the keyboard goes on to the description. With focus the cursor is in it
// when the page opens empty.
@Composable
internal fun TitleField(
    title: String,
    onType: (String) -> Unit,
    readOnly: Boolean,
    onNext: () -> Unit,
    focus: Boolean = false
) {
    val place = Modifier.fillMaxWidth().padding(vertical = Tokens.sp2)
    if (readOnly) {
        val name = title.ifBlank { "Untitled" }
        return Text(name, place.semantics { heading() }, style = Type.title, color = av.fgStrong)
    }
    val asks = remember { FocusRequester() }
    if (focus) LaunchedEffect(asks) { if (title.isEmpty()) asks.requestFocus() }
    InlineField(
        title,
        { onType(it.replace('\n', ' ')) },
        place.focusRequester(asks),
        placeholder = "Title",
        style = Type.title,
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
        keyboardActions = KeyboardActions(onNext = { onNext() })
    )
}

// What a chip shows, and what a pick does; without it nothing may change.
internal class Choice<T>(val now: T, val pick: ((T) -> Unit)?)

@Composable
private fun ValueChip(text: String, muted: Boolean, onClick: (() -> Unit)?, lead: @Composable () -> Unit) = Box(
    Modifier.heightIn(min = Tokens.touch).clip(CircleShape)
        .then(if (onClick == null) Modifier else Modifier.clickable(role = Role.Button, onClick = onClick)),
    contentAlignment = Alignment.Center
) {
    Row(
        Modifier.heightIn(min = Tokens.controlSm + Tokens.sp2).border(Tokens.hairline, av.borderCard, CircleShape)
            .padding(start = Tokens.sp4 + Tokens.gapXs, end = Tokens.sp6),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        lead()
        Text(text, style = Type.subheadline, color = if (muted) av.fgMuted else av.fg)
    }
}

private enum class Picks { Status, Project, NewProject }

// The status and the project of a task, each with its sheet.
@Composable
internal fun TaskChips(
    status: Choice<Column>,
    project: Choice<String?>,
    projects: List<String>,
    modifier: Modifier = Modifier
) {
    var open by remember { mutableStateOf<Picks?>(null) }
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        ValueChip(status.now.label, false, status.pick?.let { { open = Picks.Status } }) { StageMark(status.now.stage) }
        val named = project.now
        if (named != null || project.pick != null) {
            ValueChip(named ?: "Project", named == null, project.pick?.let { { open = Picks.Project } }) {
                if (named == null) AvIcon("add", null, Tokens.icon, tint = av.fgMuted) else ProjectMark(Stage.Waiting)
            }
        }
    }
    val close = { open = null }
    when (open) {
        Picks.Status -> StatusSheet(status.now, { status.pick?.invoke(it) }, close)
        Picks.Project -> ProjectSheet(projects, project.now, { project.pick?.invoke(it) }, close, "No project") {
            open = Picks.NewProject
        }
        Picks.NewProject -> TextDialog("New project", "", "Add", { name ->
            close()
            name.trim().ifEmpty { null }?.let { project.pick?.invoke(it) }
        }, close)
        null -> Unit
    }
}

@Composable
private fun rememberTaskImages(work: TaskWork): Attach = rememberAttach(
    work.hub,
    { work.adding += it },
    send = { name, mime, bytes ->
        val path = work.api.addImage(name, mime, bytes)
        path.onFailure { work.hub.notify("Could not add the image. The task is as it was.") }
        path.getOrNull()?.let { imageLine(name, it) }
    },
    onPath = work::add
)

// The description: a field for each run of text, with the sketches and images between them. first gets the focus after
// the title.
@Composable
internal fun ColumnScope.TaskBody(work: TaskWork, first: FocusRequester) {
    val images = rememberTaskImages(work)
    val slots = work.text.slots
    KeyboardImages({ uri, mime -> if (!work.readOnly) images.image(uri, mime) }) {
        Column(Modifier.fillMaxWidth()) {
            slots.forEachIndexed { i, slot ->
                key(i) {
                    when (slot) {
                        is Slot.Field -> TextSlot(work, i, slot, alone = slots.size == 1, first.takeIf { i == 0 })
                        is Slot.Link -> LinkSlot(work, i, slot.part)
                    }
                }
            }
        }
    }
    if (work.adding > 0) Text("Adding the image…", style = Type.subheadline, color = av.fgMuted)
}

@Composable
private fun TextSlot(work: TaskWork, i: Int, slot: Slot.Field, alone: Boolean, focus: FocusRequester?) {
    if (work.readOnly) {
        if (slot.text.isNotEmpty()) Text(slot.text, style = Type.body, color = av.fg)
        return
    }
    val last = i == work.text.slots.lastIndex
    InlineField(
        slot.text,
        { work.text.type(i, it) },
        Modifier.fillMaxWidth().heightIn(min = if (last) Tokens.touch else Tokens.sp12)
            .then(if (focus == null) Modifier else Modifier.focusRequester(focus)),
        placeholder = if (alone) "Add a description" else "",
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
        onCaret = { work.text.caretAt(i, it) }
    )
}

@Composable
private fun LinkSlot(work: TaskWork, i: Int, part: TextPart) = when (part) {
    is TextPart.Sketch -> SketchFigure(work, i, part)
    is TextPart.Image -> ImageFigure(work, i, part)
    is TextPart.Plain -> Unit
}

@Composable
private fun AddButton(icon: String, label: String, onClick: () -> Unit) = Row(
    Modifier.heightIn(min = Tokens.touch).clip(CircleShape).clickable(role = Role.Button, onClick = onClick)
        .padding(horizontal = Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    AvIcon(icon, null, Tokens.icon, tint = av.fgMuted)
    Text(label, style = Type.subheadline, color = av.fgMuted)
}

// What the description of a task can get. The icons stand where its text starts.
@Composable
internal fun AddRow(work: TaskWork) {
    val images = rememberTaskImages(work)
    FlowRow(Modifier.offset(x = -Tokens.sp4), horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
        AddButton("sketch", "Link a sketch") { work.linking = Linking() }
        AddButton("edit", "Draw one", work.first::show)
        AddButton("file-media", "Add image", images.choosePhoto)
    }
}

@Composable
internal fun NewTaskFoot(work: TaskWork, task: NewTask, projects: List<String>, onCreate: () -> Unit) {
    val images = rememberTaskImages(work)
    Column(Modifier.aboveSnacks(work.hub.shell.snackFloor).fillMaxWidth()) {
        Divider()
        TaskChips(
            Choice(task.column, task::column),
            Choice(task.project, task::project),
            projects,
            Modifier.padding(start = Tokens.listPad, top = Tokens.sp2, end = Tokens.listPad)
        )
        Row(
            Modifier.fillMaxWidth().padding(start = Tokens.sp2, end = Tokens.listPad, bottom = Tokens.sp4),
            verticalAlignment = Alignment.CenterVertically
        ) {
            // Tilework has no such icon and leaves its place empty.
            Box(contentAlignment = Alignment.Center) {
                IconBtn("sketch", "Link a sketch", { work.linking = Linking() })
                AvIcon("sketch", null, Tokens.iconLg, tint = av.fg)
            }
            IconBtn("edit", "Draw one", work.first::show, tint = av.fg)
            IconBtn("file-media", "Add image", images.choosePhoto, tint = av.fg)
            Box(Modifier.weight(1f))
            Button("Create task", onCreate, variant = ButtonVariant.Filled, enabled = task.waitsFor == null)
        }
    }
}
