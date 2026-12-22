package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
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
import no.pradhan.agentview.nativeapp.codex.Row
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

@Composable
internal fun NotesField(hub: Hub, m: Row, templates: Boolean, focus: FocusRequester) {
    val remote = m.str("notes") ?: ""
    var field by remember(m.key) { mutableStateOf(TextFieldValue(remote)) }
    val text = field.text
    var dirty by remember(m.key) { mutableStateOf(false) }
    val latest by rememberUpdatedState(text)
    val save = {
        if (dirty) {
            dirty = false
            val row = hub.codex.current(m)
            if (latest != (row.str("notes") ?: "")) hub.codex.update(row, mapOf("notes" to latest))
        }
    }
    val flush by rememberUpdatedState(save)
    LaunchedEffect(remote) { if (!dirty) field = TextFieldValue(remote) }
    LaunchedEffect(text) {
        if (dirty) {
            delay(NOTES_SAVE_MS)
            flush()
        }
    }
    DisposableEffect(m.key) { onDispose { flush() } }
    TextField(
        field,
        {
            if (it.text != text) dirty = true
            field = it
        },
        Modifier.padding(horizontal = Tokens.listPad).focusRequester(focus),
        minLines = 3,
        placeholder = "Write your notes. They stay yours; the summary is written separately."
    )
    if (templates && text.isEmpty()) {
        val chips = remember(m.key) { notesTemplateChips(m, hub.notesTemplatePicks()) }
        LRow(
            Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            for (c in chips) Chip(NOTES_TEMPLATES.getValue(c.key).label, {
                field = TextFieldValue(notesTemplateText(c.key), TextRange(notesTemplateCaret(c.key)))
                dirty = true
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
