package no.pradhan.agentview.nativeapp.codex.sheets

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalUriHandler
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.HeldField
import no.pradhan.agentview.nativeapp.codex.ReplyOps
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.chatSessionOf
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.rememberHeld
import no.pradhan.agentview.nativeapp.codex.rememberReply
import no.pradhan.agentview.nativeapp.ui.PageSheet
import no.pradhan.agentview.nativeapp.ui.ToastState

// The task's page over the list it came from. The title and the text are typed locally and saved when it closes
// (HeldText.kt); what it shows is in TaskPage.kt.
@Composable
fun EditorSheet(
    hub: Hub,
    row: Row,
    now: Long,
    actions: TaskActions,
    replies: ReplyOps,
    from: Row?,
    onMeeting: (Row) -> Unit,
    onGive: (Row) -> Unit,
    onOpenChat: (String) -> Unit,
    snack: ToastState,
    onDismiss: () -> Unit
) {
    val draft = TaskDraft(rememberHeld(hub, row, "title"), rememberHeld(hub, row, "text"))
    val latest = { hub.codex.current(row) }
    val close = {
        draft.save()
        if (draft.clash) actions.say("Not saved, changed elsewhere. Your text is kept in the task.")
        onDismiss()
    }
    val answer = Answering(rememberReply(hub, row), replies)
    val task = TaskCtx(row, latest, draft, answer, now, hub.readOnly, actions)
    val moves = TaskMoves(
        onClose = close,
        onGive = {
            close()
            onGive(latest())
        },
        meeting = from?.let(::meetingTitle),
        onSource = rememberSource(row, from, close, onMeeting, onOpenChat)
    )
    PageSheet(close) { TaskPage(task, moves, snack) }
}

internal class TaskDraft(val title: HeldField, val text: HeldField) {
    val clash get() = title.clash || text.clash

    fun save() {
        title.save()
        text.save()
    }
}

// What From opens: the meeting, the chat or the message the task came from; null when there is nothing to open.
@Composable
private fun rememberSource(
    row: Row,
    from: Row?,
    close: () -> Unit,
    onMeeting: (Row) -> Unit,
    onOpenChat: (String) -> Unit
): (() -> Unit)? {
    val uri = LocalUriHandler.current
    val chat = chatSessionOf(row.sourceUrl)
    val href = safeHref(row.sourceUrl)
    return when {
        from != null -> {
            {
                close()
                onMeeting(from)
            }
        }
        chat != null -> {
            { onOpenChat(chat) }
        }
        href != null -> {
            { uri.openUri(href) }
        }
        else -> null
    }
}
