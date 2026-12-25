package no.pradhan.agentview.nativeapp.chat.transcript.reply

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.post
import no.pradhan.agentview.nativeapp.app.hub.rewindPreview
import no.pradhan.agentview.nativeapp.app.hub.send
import no.pradhan.agentview.nativeapp.chat.composer.joinMarks
import no.pradhan.agentview.nativeapp.chat.composer.restoreUnsent
import no.pradhan.agentview.nativeapp.chat.composer.splitMarks
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.net.RewindPreview
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.rewindCmd
import no.pradhan.agentview.nativeapp.net.undoRewindCmd
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.ToastCard
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.aboveSnacks
import no.pradhan.agentview.nativeapp.ui.av

internal const val GO_BACK = "Go back to before this"
private const val GO_BACK_TITLE = "Go back to before this answer?"
private const val COMES_BACK = "Your message comes back into the box."
private const val NO_FILES = "No files changed."

data class GoBack(val allowed: Boolean, val line: String?)

// Whether you can go back with what is known of the files that change, and what is said in place of their list.
fun goBack(p: RewindPreview?): GoBack = when {
    p == null || p.error != null || p.files == null -> GoBack(false, "It can’t be seen right now which files change.")
    p.files.isEmpty() -> GoBack(true, NO_FILES)
    else -> GoBack(true, null)
}

fun wentLine(files: Int) = when (files) {
    0 -> NO_FILES
    1 -> "1 file changed back"
    else -> "$files files changed back"
}

// The box after Undo: without the message that going back put there, unless you changed it.
fun undone(box: String, message: String) = when {
    box == message -> ""
    box.startsWith("$message\n") -> box.drop(message.length + 1)
    else -> box
}

// The row the question is asked in goes away with the answer, so the app itself waits for the server.
private fun Hub.goBackTo(chat: String, prompt: Item.User, failed: (String) -> Unit) {
    viewModelScope.launch {
        val why = send(rewindCmd(prompt.id), chat)
        if (why != null) return@launch failed(why)
        val box = splitMarks(draft(chat))
        val message = splitMarks(prompt.text)
        setDraft(chat, joinMarks(restoreUnsent(box.body, message.body), message.marks + box.marks))
        composerFocus.tryEmit(chat)
    }
}

private fun Hub.undoGoBack(chat: String, text: String) = post(undoRewindCmd(), chat) { done ->
    if (!done) return@post
    val box = splitMarks(draft(chat))
    val message = splitMarks(text)
    setDraft(chat, joinMarks(undone(box.body, message.body), box.marks - message.marks.toSet()))
    draftChanged.tryEmit(chat)
}

// Loads the files that change before it asks. Without that list there is only Retry and Cancel.
@Composable
internal fun GoBackSheet(hub: Hub, chat: String, prompt: Item.User, onDismiss: () -> Unit) {
    var tries by remember { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf<String?>(null) }
    var failed by remember { mutableStateOf<String?>(null) }
    var preview by remember { mutableStateOf<RewindPreview?>(null) }
    LaunchedEffect(tries) {
        failed = null
        busy = "Looking up which files change"
        preview = attempt { hub.rewindPreview(chat, prompt.id) }.getOrNull()
        busy = null
    }
    val known = goBack(preview)
    val asks = busy == null && failed == null && known.allowed
    Sheet(onDismiss, GO_BACK_TITLE) {
        Column {
            val line = busy ?: failed ?: when {
                !known.allowed -> known.line.orEmpty()
                known.line != null -> "$COMES_BACK ${known.line}"
                else -> "$COMES_BACK These files get the text they had then:"
            }
            Text(line, Modifier.padding(bottom = Tokens.sp4), style = Type.body, color = av.fgMuted)
            if (asks) ChangedBack(preview)
            Column(Modifier.padding(top = Tokens.sp6), Arrangement.spacedBy(Tokens.sp4)) {
                if (asks) {
                    Button("Go back", {
                        busy = "Going back"
                        hub.goBackTo(chat, prompt) {
                            failed = it
                            busy = null
                        }
                    }, variant = ButtonVariant.Filled, fill = true)
                } else {
                    Button("Retry", { tries++ }, variant = ButtonVariant.Filled, enabled = busy == null, fill = true)
                }
                Button("Cancel", onDismiss, variant = ButtonVariant.Plain, fill = true)
            }
        }
    }
}

@Composable
private fun ChangedBack(preview: RewindPreview?) {
    preview?.files.orEmpty().forEach {
        Row(
            Modifier.heightIn(min = Tokens.sp20),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
            verticalAlignment = Alignment.CenterVertically
        ) {
            AvIcon("file-code", null, Tokens.icon, tint = av.fgMuted)
            Text(it, style = Type.body, color = av.fg)
        }
    }
    preview?.note?.let { Text(it, style = Type.footnote, color = av.fgMuted) }
}

// Over the box after going back, until the next message. Why an Undo was refused shows above it, so Undo can be tapped
// again.
@Composable
internal fun WentBackLine(hub: Hub, chat: String, session: SessionInfo?) {
    val went = session?.wentBack?.takeIf { !hub.readOnly } ?: return
    val at = Modifier.aboveSnacks(hub.shell.snackFloor).padding(horizontal = Tokens.listPad)
    ToastCard(wentLine(went.files), "Undo", { hub.undoGoBack(chat, went.text) }, at)
}
