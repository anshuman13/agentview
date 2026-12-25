package no.pradhan.agentview.nativeapp.sessions

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import no.pradhan.agentview.nativeapp.app.hub.rename
import no.pradhan.agentview.nativeapp.chat.RenameSheet

// What a row, the + or its menu opens over Sessions.
sealed interface SessionDialog {
    class Rename(val id: String, val title: String) : SessionDialog

    // Of the row that is held.
    class Menu(val row: SessionEntry, val id: String) : SessionDialog
}

class SessionDialogs {
    var shown by mutableStateOf<SessionDialog?>(null)

    fun close() {
        shown = null
    }
}

@Composable
internal fun ShownDialog(rows: SessionRows) {
    val hub = rows.hub
    val close = rows.dialogs::close
    when (val d = rows.dialogs.shown) {
        null -> Unit
        is SessionDialog.Rename -> RenameSheet(d.title, onSave = { hub.rename(d.id, it) }, onDismiss = close)
        is SessionDialog.Menu -> ChatMenuSheet(rows, d.row, d.id)
    }
}
