package no.pradhan.agentview.nativeapp.sessions

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.Mono
import io.github.anshuman13.tilework.SwipeAction
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.archive
import no.pradhan.agentview.nativeapp.app.hub.pin
import no.pradhan.agentview.nativeapp.chat.FindRequest
import no.pradhan.agentview.nativeapp.chat.later.laterRow
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.ui.ChatSign
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.select

// What the rows are drawn from; shown is the chat on screen beside them.
class SessionChats(val live: List<LiveChat>, val ws: Workspace, val muted: Set<String>, val shown: String?)

// A chat's row on Sessions and its pages: the sign of what it does, the title, one muted line, and its age or a pin.
// What can be done with the chat is in a sheet that a long press opens.
class SessionRows(
    val hub: Hub,
    private val chats: SessionChats,
    val dialogs: SessionDialogs,
    private val scope: CoroutineScope,
    private val opening: MutableState<String?>,
    val onOpen: () -> Unit
) {
    val live get() = chats.live
    val ws get() = chats.ws
    private val shown get() = chats.shown

    fun open(e: SessionEntry) {
        if (e.open) {
            hub.open(e.chat.id)
            onOpen()
        } else {
            openSaved(e.chat.id)
        }
    }

    fun openSaved(sessionId: String, find: FindRequest? = null) {
        scope.launch {
            opening.value = sessionId
            hub.findRequest.value = find
            if (hub.openSaved(sessionId)) onOpen() else hub.findRequest.value = null
            opening.value = null
        }
    }

    fun answerNow(e: SessionEntry) {
        hub.store.answerNow(e.chat.id)
        open(e)
    }

    fun muted(e: SessionEntry) = e.sessionId in chats.muted

    // The project under the title.
    @Composable
    fun Row(e: SessionEntry) {
        val mark = e.mark()
        ChatRow(e, mark, if (mark == ChatState.Later) e.askedAgain() else e.place, timed = mark != ChatState.Running)
    }

    // What the chat asks under the title, and how long it waits.
    @Composable
    fun NeedsRow(e: SessionEntry) = ChatRow(e, ChatState.Needs, e.chat.askText().ifEmpty { e.place })

    // On the page of its project: what it does as a word. One with a new reply is ready to read.
    @Composable
    fun ProjectRow(e: SessionEntry) {
        val state = e.mark()
        val sign = if (state == ChatState.Done) ChatSign.Ready else state?.sign()
        ChatRow(e, state, if (state == ChatState.Later) e.askedAgain() else sign?.label, sign = sign)
    }

    @Composable
    private fun ChatRow(
        e: SessionEntry,
        mark: ChatState?,
        line: String?,
        timed: Boolean = true,
        sign: ChatSign? = mark?.sign()
    ) {
        // One that waits says how long.
        val waits = mark == ChatState.Needs
        val pinned = e.pinned && !waits
        val muted = muted(e)
        val shows = timed && e.at > 0 && (waits || !pinned && !muted)
        ItemRow(
            e.chat.title.ifBlank { UNTITLED },
            { open(e) },
            sign?.let { RowLead.Sign(it) } ?: RowLead.Blank,
            line = if (opening.value == e.chat.id) "Opening" else line,
            time = if (shows) rowAge(e.at, System.currentTimeMillis()) else null,
            selected = e.chat.id == shown,
            start = pinSwipe(e),
            end = archiveSwipe(e),
            trailing = if (pinned || muted) ({ RowMarks(pinned, muted) }) else null,
            onHold = e.sessionId?.takeIf { !hub.readOnly }?.let { id -> { dialogs.shown = SessionDialog.Menu(e, id) } }
        )
    }

    private fun pinSwipe(e: SessionEntry): SwipeAction? {
        val id = e.sessionId?.takeIf { !hub.readOnly && !e.build } ?: return null
        return SwipeAction(if (e.pinned) "Unpin" else "Pin", if (e.pinned) "pinned" else "pin") {
            hub.pin(id, !e.pinned, undo = true)
        }
    }

    private fun archiveSwipe(e: SessionEntry): SwipeAction? {
        val id = e.sessionId?.takeIf { !hub.readOnly && !e.build && !e.busy } ?: return null
        return SwipeAction("Archive", "archive") { hub.archive(id) }
    }
}

// When one you put off asks again.
private fun SessionEntry.askedAgain() = laterRow(chat.later ?: 0, System.currentTimeMillis())

// A put off one has words and no sign.
fun ChatState.sign() = when (this) {
    ChatState.Needs -> ChatSign.NeedsYou
    ChatState.Running -> ChatSign.Working
    ChatState.Done -> ChatSign.NewReply
    ChatState.Failed -> ChatSign.Stopped
    ChatState.Later -> null
}

// In place of the time of a row.
@Composable
private fun RowMarks(pinned: Boolean, muted: Boolean) =
    Row(Modifier.padding(start = Tokens.sp4), horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        if (pinned) TileworkIcon("pinned", "Pinned", Tokens.iconSm, tint = palette.fgMuted)
        if (muted) TileworkIcon("bell-slash", "Muted", Tokens.iconSm, tint = palette.fgMuted)
    }

@Composable
internal fun rememberSessionRows(hub: Hub, dialogs: SessionDialogs, onOpen: () -> Unit): SessionRows {
    val live by hub.store.state.select { it.live }
    val shownId by hub.store.state.select { it.shownId }
    val beside by hub.shell.chatShows.collectAsStateWithLifecycle()
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val muted by hub.muted.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val opening = remember { mutableStateOf<String?>(null) }
    val open = rememberUpdatedState(onOpen)
    val shown = shownId.takeIf { beside }
    return remember(live, ws, muted, shown) {
        val chats = SessionChats(live.filterNot { it.archived }, ws, muted, shown)
        SessionRows(hub, chats, dialogs, scope, opening) { open.value() }
    }
}

// The age at the end of a row in the muted mono style: "now", "49m", "3h" (web RowAge).
@Composable
internal fun RowAge(
    t: Long
) = Text(rowAge(t, System.currentTimeMillis()), style = rowAgeStyle(), color = palette.fgMuted)

@Composable
internal fun rowAgeStyle() = Mono.copy(fontSize = Type.meta.fontSize, lineHeight = Type.meta.lineHeight)
