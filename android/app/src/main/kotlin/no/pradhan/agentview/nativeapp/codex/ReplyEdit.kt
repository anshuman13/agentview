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
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.ui.TabItem
import no.pradhan.agentview.nativeapp.ui.Tabs
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The reply to an ask while it is read, edited and sent. field holds the text while it is edited; leaving without
// sending keeps it as the draft.
internal class ReplyEdit(val field: HeldField, editing: MutableState<Boolean>) {
    var editing by editing
        private set
    var pick by mutableIntStateOf(0)
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf("")
        private set
    val blank get() = editing && field.typed.isBlank()

    // The text as it is shown and sent.
    fun text(row: Row): String = if (editing) field.typed else picked(row)?.draft.orEmpty()

    fun picked(row: Row) = replyDrafts(row).let { it.getOrNull(pick) ?: it.firstOrNull() }

    fun edit(text: String) {
        field.type(text)
        editing = true
    }

    fun cancel(draft: String?) {
        field.type(draft.orEmpty())
        editing = false
        error = ""
    }

    fun send(replies: ReplyOps, row: Row) {
        val text = text(row)
        if (busy || text.isBlank()) return
        busy = true
        error = ""
        replies.send(row, text, text.trim() != row.draft.orEmpty().trim()) { ok, failure ->
            busy = false
            error = if (ok) "" else failure ?: "Reply not sent"
        }
    }
}

@Composable
internal fun rememberReply(hub: Hub, row: Row): ReplyEdit {
    val field = rememberHeld(hub, row, "draft")
    val editing = rememberSaveable(row.key) { mutableStateOf(false) }
    return remember(field, editing) { ReplyEdit(field, editing) }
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
        Text(s.text(row), style = Type.body, color = av.fg)
    }
    if (s.error.isNotEmpty()) Text(s.error, style = Type.meta, color = av.err)
}
