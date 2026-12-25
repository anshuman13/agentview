package no.pradhan.agentview.nativeapp.chat.design

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.DesignNote
import no.pradhan.agentview.nativeapp.net.DesignScreen
import no.pradhan.agentview.nativeapp.net.ScreenVersion
import no.pradhan.agentview.nativeapp.net.notesAct
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The note being written: the number of one that is pinned, or null for a new one.
internal class NoteEdit(val at: Int?, val note: DesignNote)

// The unsent notes of the version on show, and the one being written. They live on the server; what was just pinned
// shows before it answers. canWrite is false while the design does not wait for you.
internal class NoteBook(
    val notes: List<DesignNote>,
    private val state: String,
    private val canWrite: Boolean,
    slot: MutableState<NoteEdit?>,
    private val onState: (String) -> Unit,
    private val onWrite: (List<DesignNote>) -> Unit
) {
    var editing by slot
        private set

    val pins = notes.mapIndexedNotNull { i, n -> Pin(i + 1, n.x, n.y, n.text, n.view).takeIf { n.state == state } }

    // The note whose pin the tap hit, else a new one on that spot.
    fun tap(spot: Spot) {
        if (!canWrite) return
        val i = nearNote(notes, state, spot)
        editing = NoteEdit(i, i?.let { notes[it] } ?: DesignNote(state, spot.x, spot.y, spot.under, view = spot.view))
    }

    fun open(i: Int) {
        onState(notes[i].state)
        editing = NoteEdit(i, notes[i])
    }

    fun save(edit: NoteEdit, text: String) {
        val all = writtenNotes(notes, edit.at, edit.note.copy(text = text))
        if (all != notes) onWrite(all)
    }

    fun close() {
        editing = null
    }
}

@Composable
internal fun rememberNoteBook(
    hub: Hub,
    facts: DesignFacts,
    screen: DesignScreen,
    version: Int,
    state: String,
    onState: (String) -> Unit
): NoteBook {
    val at = ScreenVersion(screen.id, version)
    val server = notesOn(screen, version)
    var mine by remember(at) { mutableStateOf<List<DesignNote>?>(null) }
    val slot = remember(at) { mutableStateOf<NoteEdit?>(null) }
    // An older answer can arrive after a newer note, so only the same notes, or none after a send, take over.
    LaunchedEffect(server) { if (server == mine || server.isEmpty()) mine = null }
    val canWrite = !hub.readOnly && takesAnswers(facts.design, facts.run, facts.running)
    return NoteBook(mine ?: server, state, canWrite, slot, onState) { all ->
        mine = all
        hub.answer(facts, notesAct(at, all)) { if (!it) mine = null }
    }
}

// The sheet of the note being written.
@Composable
internal fun NoteEditor(book: NoteBook) {
    val edit = book.editing ?: return
    NoteSheet(edit, (edit.at ?: book.notes.size) + 1, { book.save(edit, it) }, book::close)
}

// Writes a note for a tapped spot, or changes one.
@Composable
private fun NoteSheet(edit: NoteEdit, n: Int, onSave: (String) -> Unit, onDismiss: () -> Unit) {
    var text by rememberSaveable { mutableStateOf(edit.note.text) }
    val focus = remember { FocusRequester() }
    val save = { said: String ->
        onSave(said)
        onDismiss()
    }
    Sheet(onDismiss, "Note $n", full = false) {
        LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
        Column(Modifier.padding(horizontal = Tokens.sp4), verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
            if (edit.note.under.isNotEmpty()) {
                Text("On \u201c${edit.note.under}\u201d", style = Type.footnote, color = av.fgMuted)
            }
            TextField(
                text,
                { text = it },
                Modifier.fillMaxWidth().focusRequester(focus),
                placeholder = "What should change here?",
                minLines = 2
            )
            Button(
                "Pin note",
                { save(text.trim()) },
                Modifier.fillMaxWidth(),
                variant = ButtonVariant.Filled,
                enabled = text.isNotBlank(),
                fill = true
            )
            if (edit.at != null) {
                Button(
                    "Remove this note",
                    { save("") },
                    Modifier.fillMaxWidth(),
                    variant = ButtonVariant.Danger,
                    fill = true
                )
            }
        }
    }
}

// Every note that goes with the next message, also those of another state.
@Composable
internal fun NoteList(notes: List<DesignNote>, onOpen: (Int) -> Unit, onDismiss: () -> Unit) =
    Sheet(onDismiss, "Notes", padded = false, full = false) {
        Group {
            notes.forEachIndexed { i, n ->
                if (i > 0) Hairline(lead = true)
                val place = listOf(stateLabel(n.state), n.under).filter { it.isNotEmpty() }.joinToString(" \u00b7 ")
                ListRow(n.text, place, leading = { PinMark(i + 1) }, onClick = { onOpen(i) })
            }
        }
    }
