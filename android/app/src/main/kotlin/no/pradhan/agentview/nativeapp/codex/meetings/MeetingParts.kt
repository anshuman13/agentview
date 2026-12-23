package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.notesTemplatePicks
import no.pradhan.agentview.nativeapp.app.hub.rememberNotesTemplate
import no.pradhan.agentview.nativeapp.codex.ChangedElsewhere
import no.pradhan.agentview.nativeapp.codex.HeldField
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.parseWhen
import no.pradhan.agentview.nativeapp.codex.rememberHeld
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.stripWhen
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural
import androidx.compose.foundation.layout.Row as LRow

// Held by the page, so notes scrolled out of view are still saved.
@Composable
internal fun rememberNotes(hub: Hub, m: Row): HeldField {
    val notes = rememberHeld(hub, m, "notes")
    LaunchedEffect(notes, notes.typed) {
        delay(NOTES_SAVE_MS)
        notes.save()
    }
    return notes
}

// The headings to start from show while you are in the empty field.
@Composable
internal fun NotesField(hub: Hub, m: Row, notes: HeldField, templates: Boolean, focus: FocusRequester) {
    var focused by remember { mutableStateOf(false) }
    var caret by remember(m.key) { mutableStateOf(TextFieldValue(notes.typed)) }
    val field = if (caret.text == notes.typed) caret else TextFieldValue(notes.typed)
    val type = { v: TextFieldValue ->
        caret = v
        notes.type(v.text)
    }
    TextField(
        field,
        type,
        Modifier.padding(horizontal = Tokens.listPad).focusRequester(focus)
            .onFocusChanged { focused = it.isFocused },
        minLines = 3,
        placeholder = "Write your notes"
    )
    ChangedElsewhere(notes, Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4))
    if (templates && focused && notes.typed.isEmpty()) {
        val chips = remember(m.key) { notesTemplateChips(m, hub.notesTemplatePicks()) }
        LRow(
            Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            for (c in chips) Chip(NOTES_TEMPLATES.getValue(c.key).label, {
                type(TextFieldValue(notesTemplateText(c.key), TextRange(notesTemplateCaret(c.key))))
                hub.rememberNotesTemplate(m, c.key)
            }, on = c.selected)
        }
    }
}

@Composable
internal fun Pending(
    text: String
) = Text(text, Modifier.padding(horizontal = Tokens.sp8, vertical = Tokens.sp2), style = Type.body, color = av.fgMuted)

@Composable
internal fun Fold(label: String, count: Int, open: Boolean, onToggle: () -> Unit) {
    if (count == 0) return
    SectionHeader(label, open = open, onToggle = onToggle)
}

// Asked while it can still be recorded: the answer tells the hub who the room's voice is.
@Composable
internal fun RoomQuestion(c: MeetingCtx, room: String) {
    val answer = { me: Int -> c.actions.change(c.m, mapOf("room_me" to me), "Saved") }
    LRow(
        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Text("On the room mic in $room?", Modifier.weight(1f), style = Type.subheadline, color = av.fgMuted)
        Button("No", { answer(0) }, size = ButtonSize.Sm)
        Button("Yes", { answer(1) }, size = ButtonSize.Sm)
    }
}

internal fun makeAction(c: MeetingCtx, text: String): Row? {
    val at = parseWhen(text, c.now)
    val title = stripWhen(text, at).ifEmpty { text }
    return c.hub.codex.capture(title, "open", c.m.profile, at?.at, mapOf("meeting_id" to c.m.id))
}

// The unticked lines of the notes that are no action yet.
@Composable
internal fun NoteActions(c: MeetingCtx, all: List<Row>) {
    val titles = all.filter { it.status == "open" || it.status == "done" }.map { shownTitle(it) }
    val lines = unmadeActions(c.m.str("notes") ?: "", titles) { t -> stripWhen(t, parseWhen(t, c.now)) }
    if (lines.isEmpty()) return
    MoreRow("Add ${plural(lines.size, "action")} from your notes", { addActions(c, lines) }, start = Tokens.listPad)
}

private fun addActions(c: MeetingCtx, lines: List<String>) {
    val made = lines.mapNotNull { makeAction(c, it) }
    if (made.isEmpty()) return
    c.actions.undoable("Added ${plural(made.size, "action")}") {
        made.forEach { c.hub.codex.update(it, mapOf("deleted" to true)) }
    }
}

private const val NOTES_SAVE_MS = 800L
