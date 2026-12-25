package no.pradhan.agentview.nativeapp.chat.waiting

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.changeWaiting
import no.pradhan.agentview.nativeapp.app.hub.removeWaiting
import no.pradhan.agentview.nativeapp.app.hub.submit
import no.pradhan.agentview.nativeapp.chat.composer.joinMarks
import no.pradhan.agentview.nativeapp.chat.composer.markName
import no.pradhan.agentview.nativeapp.chat.composer.restoreUnsent
import no.pradhan.agentview.nativeapp.chat.composer.splitMarks
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

private const val LINES = 4

private val WaitingMessage.canChange get() = WaitingAction.Remove in actions

// All that waits in `chat`, in the order it is read. A tap opens a message to read, change or remove it.
@Composable
internal fun WaitingPage(hub: Hub, chat: String, onBack: () -> Unit) {
    val compacting by hub.store.state.select(chat) { it.shownId == chat && it.session?.compacting == true }
    val messages = rememberWaiting(hub, chat, compacting)
    // As it was when it was opened: the agent can read it meanwhile.
    var opened by rememberSaveable { mutableStateOf<Pair<String, String>?>(null) }
    var removing by remember { mutableStateOf(false) }
    val remove = { ids: List<String> ->
        removing = true
        hub.removeWaiting(ids, chat) { removing = false }
    }
    val can = messages.filter { it.canChange && !hub.readOnly }
    Column(Modifier.fillMaxSize()) {
        PageHeader("Waiting messages", onBack) {
            if (can.isNotEmpty()) {
                IconBtn("trash", "Remove all", { remove(can.map { it.id }) }, enabled = !removing)
            }
        }
        WaitingRows(messages, !hub.readOnly) { opened = it.id to it.sent }
    }
    opened?.let { (id, sent) ->
        val change = remember(id) { Change(hub, chat, id, sent) }
        val close = { opened = null }
        Sheet(close, "Change the message", full = false) {
            if (messages.any { it.id == id }) {
                ChangeForm(change, close) {
                    remove(listOf(id))
                    close()
                }
            } else {
                ReadMeanwhile(change, close)
            }
        }
    }
}

@Composable
private fun WaitingRows(messages: List<WaitingMessage>, enabled: Boolean, onOpen: (WaitingMessage) -> Unit) {
    if (messages.isEmpty()) {
        return Text("Nothing waits.", Modifier.padding(Tokens.listPad), style = Type.body, color = av.fgMuted)
    }
    LazyColumn {
        itemsIndexed(messages, key = { _, m -> m.id }) { i, m ->
            if (i > 0) Hairline()
            ListRow(
                m.text,
                leading = { Text("${i + 1}", style = Type.body, color = av.fgMuted) },
                muted = m.sending,
                onClick = if (m.canChange && enabled) ({ onOpen(m) }) else null
            )
        }
    }
}

// The new words of a message, whose files stay.
private class Change(val hub: Hub, val chat: String, val id: String, sent: String) {
    private val was = splitMarks(sent)
    val files = was.marks.joinToString(transform = ::markName)
    var words by mutableStateOf(was.body.trim())
    var failed by mutableStateOf<String?>(null)
    var saving by mutableStateOf(false)
    val text get() = joinMarks(words.trim(), was.marks).trim()
    val ready get() = text.isNotEmpty() && !saving
    val same get() = words.trim() == was.body.trim()

    // True once it waits with the new words. One that was read meanwhile stays open and says so.
    suspend fun save(): Boolean {
        saving = true
        failed = hub.changeWaiting(id, text, chat)
        saving = false
        val waits = hub.outbox.items.value.any { it.id == id } ||
            hub.store.state.value.events.any { it.id == id && it.queued && it.text == text }
        return failed == null && waits
    }

    fun sendAsNew() = hub.submit(text, steer = false) { hub.setDraft(chat, restoreUnsent(hub.draft(chat), text)) }
}

@Composable
private fun ChangeForm(change: Change, onClose: () -> Unit, onRemove: () -> Unit) {
    val scope = rememberCoroutineScope()
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        Words(change)
        val label = if (change.failed == null) "Save" else "Retry"
        val save = { if (change.same) onClose() else scope.launch { if (change.save()) onClose() }.let {} }
        Button(label, save, variant = ButtonVariant.Filled, fill = true, enabled = change.ready)
        Button("Remove", onRemove, variant = ButtonVariant.Danger, fill = true, enabled = !change.saving)
    }
}

// The agent has the old words. The new ones can go as a message of their own.
@Composable
private fun ReadMeanwhile(change: Change, onClose: () -> Unit) =
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        Words(change)
        Text("The chat read this message while you changed it.", style = Type.body, color = av.fg)
        val send = {
            change.sendAsNew()
            onClose()
        }
        Button("Send as a new message", send, variant = ButtonVariant.Filled, fill = true, enabled = change.ready)
    }

@Composable
private fun Words(change: Change) {
    TextField(change.words, { change.words = it }, minLines = LINES, error = change.failed)
    if (change.files.isNotEmpty()) Text(change.files, style = Type.meta, color = av.fgMuted)
}
