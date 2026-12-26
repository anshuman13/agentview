package no.pradhan.agentview.nativeapp.codex

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.ui.TabItem
import no.pradhan.agentview.nativeapp.ui.Tabs
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The reply to an ask while it is read, edited and sent. field holds the text while it is edited; leaving without
// sending keeps it as the draft.
internal class ReplyEdit(
    val field: HeldField,
    editing: MutableState<Boolean>,
    private val desk: ReplyDesk,
    private val key: String
) {
    var editing by editing
        private set
    var pick by mutableIntStateOf(0)

    // Null while it is only a draft, or could not be sent.
    val sending get() = desk.wait.of(key).takeUnless { it is Sending.Failed }
    val busy get() = sending != null || desk.change.works(key)
    val error get() = (desk.wait.of(key) as? Sending.Failed)?.why ?: desk.change.failure(key).orEmpty()

    // Why the reply, or the question before it, did not go out.
    val failed get() = (desk.wait.of(key) as? Sending.Failed)?.why
    val blank get() = editing && field.typed.isBlank()

    // The text as it is shown and sent.
    fun text(row: Row): String = if (editing) field.typed else picked(row)?.draft.orEmpty()

    fun picked(row: Row) = replyDrafts(row).let { it.getOrNull(pick) ?: it.firstOrNull() }

    fun edit(text: String) {
        field.type(text)
        editing = true
    }

    // One that did not go out, back in the field.
    fun writeOn(row: Row) {
        val text = text(row)
        desk.wait.forget(key)
        edit(text)
    }

    fun again(replies: ReplyOps, row: Row) = when {
        failed == null -> Unit
        askedInstead(row) != null -> ask(replies, row)
        else -> send(replies, row)
    }

    // The question that did not go out, while the reply still says that you will ask.
    fun askedInstead(row: Row): AskFirst? = asking?.takeIf { toAsk(row) != null }

    // What did not go out, as the card shows it.
    fun toCopy(row: Row) = askedInstead(row)?.question ?: text(row)

    fun cancel(draft: String?) {
        field.type(draft.orEmpty())
        editing = false
        clearError()
    }

    // Ends the editing and keeps the text as the draft.
    fun rest() {
        if (editing) {
            field.save()
            pick = 0
        }
        editing = false
        desk.wait.forget(key)
    }

    private fun clearError() {
        desk.wait.forget(key)
        desk.change.forget(key)
    }

    // The only way a reply goes out: it waits for Undo first, and nothing is sent when the app closes meanwhile.
    fun send(replies: ReplyOps, row: Row) {
        val text = text(row)
        if (busy || text.isBlank() || !replies.allowed()) return
        val edited = desk.change.wasChanged(key) || text.trim() != row.draft.orEmpty().trim()
        clearError()
        desk.wait.start(row) { done -> replies.send(row, text, edited, done = done) }
    }

    fun toAsk(row: Row): AskFirst? = if (editing) null else toAsk(row, text(row))

    // The question on its way out.
    val asking get() = desk.wait.asking(key)

    // Like Send it waits for Undo first. The reply itself stays, and says that you asked once the question went out.
    fun ask(replies: ReplyOps, row: Row) {
        val first = toAsk(row)
        if (busy || first == null || !replies.allowed()) return
        val text = text(row)
        clearError()
        desk.wait.start(row, first) { done ->
            replies.askFirst(row, text) { reply, why ->
                if (reply != null) pick = 0
                done(reply, why)
            }
        }
    }

    fun undo() = desk.wait.undo(key)
}

@Composable
internal fun rememberReply(hub: Hub, row: Row): ReplyEdit {
    val field = rememberHeld(hub, row, "draft")
    val editing = rememberSaveable(row.key) { mutableStateOf(false) }
    val reply = remember(field, editing) { ReplyEdit(field, editing, hub.replies, row.key) }
    // Android may end the app once it is in the background.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { if (reply.editing) field.save() }
    return reply
}

// The text that goes out, or the field to change it in, and why it was not sent.
@Composable
internal fun ColumnScope.ReplyWords(s: ReplyEdit, row: Row) {
    if (s.editing) {
        val focus = remember { FocusRequester() }
        LaunchedEffect(focus) { focus.requestFocus() }
        TextField(s.text(row), s.field::type, Modifier.focusRequester(focus), placeholder = "Write a reply")
        ChangedElsewhere(s.field)
    } else {
        val drafts = replyDrafts(row)
        if (drafts.size > 1) {
            Tabs(drafts.mapIndexed { i, d -> TabItem("$i", d.label) }, "${s.pick}", { s.pick = it.toInt() })
        }
        val text = s.text(row)
        Text(text, style = Type.body, color = av.fg)
        val asked = askedUnder(row, text, System.currentTimeMillis())
        if (asked != null) Text(asked, style = Type.meta, color = av.fgMuted)
    }
    if (s.error.isNotEmpty()) Text(s.error, style = Type.meta, color = av.err)
}
