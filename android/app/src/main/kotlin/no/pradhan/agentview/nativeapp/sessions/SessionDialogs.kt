package no.pradhan.agentview.nativeapp.sessions

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.archive
import no.pradhan.agentview.nativeapp.app.hub.closeChat
import no.pradhan.agentview.nativeapp.app.hub.rename
import no.pradhan.agentview.nativeapp.chat.NewChatSheet
import no.pradhan.agentview.nativeapp.chat.RenameDialog
import no.pradhan.agentview.nativeapp.chat.chats.Answer
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.asked
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.select

// What a row, the + or its menu opens over Sessions.
sealed interface SessionDialog {
    class Rename(val id: String, val title: String) : SessionDialog

    class Archive(val id: String, val title: String) : SessionDialog

    class Close(val chat: LiveChat) : SessionDialog

    class Answer(val chat: String) : SessionDialog

    class Builds(val id: String) : SessionDialog

    // A new chat, in this project when one is given.
    class New(val project: String?) : SessionDialog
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
        is SessionDialog.Rename -> RenameDialog(d.title, onSave = { hub.rename(d.id, it) }, onDismiss = close)
        is SessionDialog.Archive -> ConfirmDialog(
            "Archive this chat?",
            "${d.title.ifBlank { UNTITLED }}\n\nYou can restore it from the bin for 7 days.",
            "Archive",
            { hub.archive(d.id) },
            onDismiss = close
        )
        is SessionDialog.Close -> ConfirmDialog(
            "Close this chat?",
            "${d.chat.title}\n\nThe agent is still working on it and will stop. The transcript is kept.",
            "Close",
            { hub.closeChat(d.chat.id) },
            onDismiss = close
        )
        is SessionDialog.Answer -> AnswerSheet(rows, d.chat, close)
        is SessionDialog.Builds -> Sheet(close, "Builds", padded = false, full = false) {
            BuildRows(hub, d.id) {
                close()
                rows.onOpen()
            }
        }
        is SessionDialog.New -> NewSheet(rows, d.project, close)
    }
}

// The ask the chat has now, so the next one takes its place, and the sheet goes with the last.
@Composable
private fun AnswerSheet(rows: SessionRows, chat: String, onDismiss: () -> Unit) {
    val c = rows.live.firstOrNull { it.id == chat }
    val asked = remember(c?.request) { c?.asked }
    if (c == null || asked == null) {
        val dismiss by rememberUpdatedState(onDismiss)
        LaunchedEffect(Unit) { dismiss() }
        return
    }
    Sheet(onDismiss, c.title.ifBlank { UNTITLED }, padded = false, full = false) {
        Answer(rows.hub, chat, asked) {
            onDismiss()
            rows.hub.open(chat)
            rows.onOpen()
        }
    }
}

@Composable
private fun NewSheet(rows: SessionRows, project: String?, onDismiss: () -> Unit) {
    val hub: Hub = rows.hub
    val cwd by hub.store.state.select { it.session?.cwd }
    val (here, choices) = remember(rows, cwd) { newChatChoices(groupByRepo(rows.live, rows.ws), rows.ws, cwd) }
    NewChatSheet(hub, project, choices, onDismiss, initial = here)
}
