package no.pradhan.agentview.nativeapp.codex

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.tasks.Suggestion
import no.pradhan.agentview.nativeapp.codex.tasks.tagList
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.LocalSheetPadded
import no.pradhan.agentview.nativeapp.ui.Panel
import no.pradhan.agentview.nativeapp.ui.TabItem
import no.pradhan.agentview.nativeapp.ui.Tabs
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// field holds the reply while it is edited; leaving without sending keeps it as the draft.
private class ReplyEdit(val field: HeldField, editing: MutableState<Boolean>) {
    var editing by editing
    var pick by mutableIntStateOf(0)
    var busy by mutableStateOf(false)
    var error by mutableStateOf("")

    fun edit(text: String) {
        field.type(text)
        editing = true
    }

    fun cancel(draft: String?) {
        field.type(draft.orEmpty())
        editing = false
        error = ""
    }

    fun send(replies: ReplyOps, row: Row, text: String) {
        busy = true
        error = ""
        replies.send(row, text, text.trim() != row.draft.orEmpty().trim()) { ok, failure ->
            busy = false
            error = if (ok) "" else failure ?: "Reply not sent"
        }
    }
}

// The reply to an ask: the drafted text on a card with Edit and Send, or Write a reply when there is no draft. Only a
// tap on Send posts it, and the hub still refuses when the thread changed since the draft. A closed task keeps its
// card, with enabled off. It insets itself, except in a padded sheet.
@Composable
fun DraftedReply(
    hub: Hub,
    row: Row,
    replies: ReplyOps,
    modifier: Modifier = Modifier,
    enabled: Boolean = true
) {
    val field = rememberHeld(hub, row, "draft")
    val editing = rememberSaveable(row.key) { mutableStateOf(false) }
    val s = remember(field, editing) { ReplyEdit(field, editing) }
    val drafts = replyDrafts(row)
    val shown = drafts.getOrNull(s.pick) ?: drafts.firstOrNull()
    if (shown == null && !s.editing) {
        WriteReply(row, enabled, { s.edit("") }, modifier)
        return
    }
    val text = if (s.editing) field.typed else shown?.draft.orEmpty()
    Column(modifier, verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
        Box(Modifier.padding(horizontal = if (LocalSheetPadded.current) 0.dp else Tokens.listPad)) {
            // The hub writes a holding note when only you can decide.
            ReplyText(s, if (decides(row)) "Holding note" else "Your reply", text, drafts)
        }
        ReplyButtons(s, row, enabled && !s.busy, text) { s.send(replies, row, text) }
    }
}

private fun decides(row: Row) = "needs-you" in tagList(row.tags)

@Composable
private fun WriteReply(row: Row, enabled: Boolean, onWrite: () -> Unit, modifier: Modifier = Modifier) {
    val uri = LocalUriHandler.current
    val place = replyPlace(row)
    if (place == ReplyPlace.None) return
    ButtonRow(modifier) {
        Button("Write a reply", {
            if (place == ReplyPlace.Here) onWrite() else safeHref(row.sourceUrl)?.let(uri::openUri)
        }, Modifier.weight(1f), enabled = enabled)
    }
}

@Composable
private fun ReplyText(s: ReplyEdit, label: String, text: String, drafts: List<Suggestion>) = Panel {
    Text(label, style = Type.meta, color = av.fgMuted)
    if (s.editing) {
        val focus = remember { FocusRequester() }
        LaunchedEffect(focus) { focus.requestFocus() }
        TextField(text, s.field::type, Modifier.focusRequester(focus), placeholder = "Write a reply")
        ChangedElsewhere(s.field)
    } else {
        if (drafts.size > 1) {
            Tabs(drafts.mapIndexed { i, d -> TabItem("$i", d.label) }, "${s.pick}", { s.pick = it.toInt() })
        }
        Text(text, style = Type.body, color = av.fg)
    }
    if (s.error.isNotEmpty()) Text(s.error, style = Type.meta, color = av.err)
}

@Composable
private fun ReplyButtons(s: ReplyEdit, row: Row, enabled: Boolean, text: String, onSend: () -> Unit) = ButtonRow {
    if (s.editing) {
        Button("Cancel", { s.cancel(row.draft) }, Modifier.weight(1f), enabled = enabled)
    } else {
        Button("Edit", { s.edit(text) }, Modifier.weight(1f), enabled = enabled)
    }
    Button(
        if (decides(row)) "Send note" else "Send",
        onSend,
        Modifier.weight(1f),
        // A holding note is not the answer, so it is not the button to press.
        variant = if (decides(row)) ButtonVariant.Outlined else ButtonVariant.Filled,
        enabled = enabled && text.isNotBlank()
    )
}
