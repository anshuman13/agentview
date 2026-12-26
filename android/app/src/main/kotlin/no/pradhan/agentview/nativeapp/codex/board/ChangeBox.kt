package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.input.KeyboardCapitalization
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.Divider
import io.github.anshuman13.tilework.InlineField
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TextField
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.chat.composer.SendCircle
import no.pradhan.agentview.nativeapp.chat.design.DESIGN_STATES
import no.pradhan.agentview.nativeapp.chat.design.NoteBook
import no.pradhan.agentview.nativeapp.chat.design.NoteEdit
import no.pradhan.agentview.nativeapp.chat.design.NoteEditor
import no.pradhan.agentview.nativeapp.chat.design.NotesToSend
import no.pradhan.agentview.nativeapp.net.ScreenVersion

private const val LINES = 6

// The notes on the version on show, as the design step has them. They wait on this phone until they are sent.
@Composable
internal fun rememberSketchNotes(work: TaskWork, key: SketchKey): NoteBook {
    val version = work.sketches[key].shown?.version?.version
    val slot = remember(key, version) { mutableStateOf<NoteEdit?>(null) }
    val change = work.changeOf(key)
    val canWrite = work.refines && version != null
    return NoteBook(change.notes(version), DESIGN_STATES.first(), canWrite, slot, {}) { notes ->
        if (version != null) change.pin(version, notes)
    }
}

// Under a sketch: what happens to its next version, the notes on it and the field.
@Composable
internal fun ChangeBox(work: TaskWork, key: SketchKey, book: NoteBook, modifier: Modifier = Modifier) {
    val state = work.sketches[key]
    val (drawing, version) = state.drawing to state.shown?.version?.version
    if (work.card == null || (version == null && drawing == null)) return
    val change = work.changeOf(key)
    val failed = drawing?.takeIf { it.failed }
    LaunchedEffect(change, failed, version) { change.follow(failed, version) }
    if (!work.refines && drawing == null) return
    Column(modifier.fillMaxWidth()) {
        Divider()
        Column(
            Modifier.padding(start = Tokens.sp6, end = Tokens.sp4),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp2)
        ) {
            if (drawing != null) NextVersion(work, key, drawing, version != null)
            change.refused?.let { Line("Not sent: $it", failed = true) }
            if (book.notes.isNotEmpty()) NotesToSend(ScreenVersion(key.screen, version ?: 0), book)
        }
        if (work.refines) ChangeField(change, book.notes.isNotEmpty()) { work.sendChange(key) }
    }
    NoteEditor(book)
}

@Composable
private fun Line(text: String, modifier: Modifier = Modifier, failed: Boolean = false) = Text(
    text,
    modifier.padding(top = Tokens.sp4),
    style = Type.subheadline,
    color = if (failed) palette.err else palette.fgMuted
)

// Without a version yet the place of the picture says that one is drawn.
@Composable
private fun NextVersion(work: TaskWork, key: SketchKey, drawing: SketchDrawing, hasPicture: Boolean) {
    val n = drawing.version
    if (drawing.failed) {
        Row(
            Modifier.fillMaxWidth().padding(top = Tokens.sp4),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            val why = drawing.why?.let { ": $it" }.orEmpty()
            Text("Version $n was not drawn$why", Modifier.weight(1f), style = Type.subheadline, color = palette.err)
            if (work.refines) {
                val busy = work.changeOf(key).busy
                Button("Retry", { work.sendChange(key) }, size = ButtonSize.Sm, enabled = !busy)
            }
        }
    } else if (hasPicture) {
        Line("Drawing version $n")
    }
    val next = drawing.waiting ?: return
    OneLine(
        "Next: ${next.ifEmpty { "your notes" }.replace('\n', ' ')}",
        style = Type.subheadline,
        color = palette.fgMuted
    )
}

@Composable
private fun ChangeField(change: SketchChange, hasNotes: Boolean, onSend: () -> Unit) = Row(
    Modifier.fillMaxWidth().padding(start = Tokens.sp6),
    verticalAlignment = Alignment.Bottom
) {
    InlineField(
        change.text,
        change::type,
        "What should change in this sketch?",
        Modifier.weight(1f).align(Alignment.CenterVertically).padding(vertical = Tokens.sp4),
        placeholder = "What should change in this sketch?",
        style = Type.callout,
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
        maxLines = LINES
    )
    val canSend = !change.busy && (hasNotes || change.text.isNotBlank())
    SendCircle("Send", canSend, onSend) {
        TileworkIcon("arrow-up", null, Tokens.iconLg, tint = if (canSend) palette.bg else palette.fgMuted)
    }
}

// Asks for the line of text that a new sketch is drawn from.
@Composable
internal fun DrawSheet(first: FirstSketch, onDraw: () -> Unit) = Sheet(
    { first.open = false },
    "Draw one",
    full = false
) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    Column(Modifier.padding(horizontal = Tokens.sp4), verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
        TextField(
            first.text,
            { first.text = it },
            Modifier.fillMaxWidth().focusRequester(focus),
            placeholder = "What should the sketch show?",
            minLines = 2,
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
        )
        first.refused?.let { Text(it, style = Type.subheadline, color = palette.err) }
        Button(
            if (first.busy) "Starting the drawing\u2026" else "Draw",
            onDraw,
            Modifier.fillMaxWidth(),
            variant = ButtonVariant.Filled,
            enabled = !first.busy && first.text.isNotBlank(),
            fill = true
        )
    }
}
