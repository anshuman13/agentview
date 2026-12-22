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
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.notesTemplatePicks
import no.pradhan.agentview.nativeapp.app.hub.readWithRoomMic
import no.pradhan.agentview.nativeapp.app.hub.rememberNotesTemplate
import no.pradhan.agentview.nativeapp.codex.ChangedElsewhere
import no.pradhan.agentview.nativeapp.codex.HeldField
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.rememberHeld
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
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

@Composable
internal fun NotesField(hub: Hub, m: Row, notes: HeldField, templates: Boolean, focus: FocusRequester) {
    var caret by remember(m.key) { mutableStateOf(TextFieldValue(notes.typed)) }
    val field = if (caret.text == notes.typed) caret else TextFieldValue(notes.typed)
    val type = { v: TextFieldValue ->
        caret = v
        notes.type(v.text)
    }
    TextField(
        field,
        type,
        Modifier.padding(horizontal = Tokens.listPad).focusRequester(focus),
        minLines = 3,
        placeholder = "Write your notes. They stay yours; the summary is written separately."
    )
    ChangedElsewhere(notes, Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4))
    if (templates && notes.typed.isEmpty()) {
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
    SectionHeader(label, count.toString(), open = open, onToggle = onToggle)
}

@Composable
internal fun RoomMic(hub: Hub, m: Row) {
    val room = m.str("room") ?: ""
    var busy by remember(m.key) { mutableStateOf(false) }
    Group {
        ListRow("On the room mic?", room, trailing = {
            Button("No", {
                hub.codex.update(m, mapOf("room_me" to 0))
            }, variant = ButtonVariant.Plain, size = ButtonSize.Sm, enabled = !busy)
            Button(if (busy) "Reading" else "Yes", {
                busy = true
                hub.readWithRoomMic(m) { busy = false }
            }, variant = ButtonVariant.Filled, size = ButtonSize.Sm, enabled = !busy)
        })
    }
}

private const val NOTES_SAVE_MS = 800L
