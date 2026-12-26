package no.pradhan.agentview.nativeapp.codex

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.LocalSheetPadded
import no.pradhan.agentview.nativeapp.ui.Panel
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The reply to an ask: the drafted text on a card with Edit and Send, or Write a reply when there is no draft. Only a
// tap on Send posts it, and the hub still refuses when the thread changed since the draft. A closed task keeps its
// card, with enabled off. After the tap it says when the reply goes out, with Undo. It insets itself, except in a
// padded sheet.
@Composable
fun DraftedReply(
    hub: Hub,
    row: Row,
    replies: ReplyOps,
    modifier: Modifier = Modifier,
    enabled: Boolean = true
) {
    val s = rememberReply(hub, row)
    if (s.picked(row) == null && !s.editing) {
        WriteReply(row, enabled, { s.edit("") }, modifier)
        return
    }
    val sending = s.sending
    Column(modifier, verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
        Box(Modifier.padding(horizontal = if (LocalSheetPadded.current) 0.dp else Tokens.listPad)) {
            Panel { if (sending == null) DraftText(s, row) else SendingText(sending, row, s.asking) }
        }
        when (sending) {
            null -> {
                AskButton(s, row, enabled && !s.busy) { s.ask(replies, row) }
                ReplyButtons(s, row, enabled && !s.busy) { s.send(replies, row) }
            }
            is Sending.Waits -> ButtonRow { Button("Undo", s::undo, Modifier.weight(1f)) }
            else -> Unit
        }
    }
}

@Composable
private fun ColumnScope.DraftText(s: ReplyEdit, row: Row) {
    Text(if (decides(row)) "Suggested reply, you decide" else "Your reply", style = Type.meta, color = av.fgMuted)
    ReplyWords(s, row)
}

@Composable
internal fun SendingText(sending: Sending, row: Row, asking: AskFirst?) = Column {
    Text(asking?.sending ?: sendingTitle(sending, row), style = Type.headline, color = av.fg)
    Text(sendingLine(sending), style = Type.meta, color = av.fgMuted)
    // It was not on the card before, so it can be read while Undo still stops it.
    if (asking != null) Text(asking.question, style = Type.body, color = av.fg)
}

@Composable
private fun WriteReply(row: Row, enabled: Boolean, onWrite: () -> Unit, modifier: Modifier = Modifier) {
    val uri = LocalUriHandler.current
    val place = replyPlace(row)
    if (place == ReplyPlace.None) return
    ButtonRow(modifier) {
        Button("Write a reply", {
            if (place == ReplyPlace.Here) onWrite() else safeHref(row.sourceUrl)?.let(uri::openUri)
        }, Modifier.weight(1f), ButtonVariant.Filled, enabled = enabled)
    }
}

@Composable
private fun AskButton(s: ReplyEdit, row: Row, enabled: Boolean, onAsk: () -> Unit) {
    val first = s.toAsk(row) ?: return
    ButtonRow { Button(first.label, onAsk, Modifier.weight(1f), enabled = enabled) }
}

@Composable
private fun ReplyButtons(s: ReplyEdit, row: Row, enabled: Boolean, onSend: () -> Unit) = ButtonRow {
    if (s.editing) {
        Button("Cancel", { s.cancel(row.draft) }, Modifier.weight(1f), enabled = enabled)
    } else {
        Button("Edit", { s.edit(s.text(row)) }, Modifier.weight(1f), enabled = enabled)
    }
    Button(
        "Send",
        onSend,
        Modifier.weight(1f),
        // This draft assumes what you would decide, so it is not the button to press without reading.
        variant = if (decides(row)) ButtonVariant.Outlined else ButtonVariant.Filled,
        enabled = enabled && s.text(row).isNotBlank()
    )
}
