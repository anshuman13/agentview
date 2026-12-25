package no.pradhan.agentview.nativeapp.sessions

import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.closeChat
import no.pradhan.agentview.nativeapp.app.hub.markUnread
import no.pradhan.agentview.nativeapp.app.hub.pin
import no.pradhan.agentview.nativeapp.app.hub.resume
import no.pradhan.agentview.nativeapp.app.hub.retryTurn
import no.pradhan.agentview.nativeapp.app.hub.setMuted
import no.pradhan.agentview.nativeapp.chat.FindRequest
import no.pradhan.agentview.nativeapp.chat.later.laterRow
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.asked
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.ChatSign
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.MenuEntries
import no.pradhan.agentview.nativeapp.ui.MenuEntry
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.RowSwipe
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

// What the rows are drawn from; shown is the chat on screen beside them.
class SessionChats(val live: List<LiveChat>, val ws: Workspace, val muted: Set<String>, val shown: String?)

// A chat's row on Sessions and its pages: the sign of what it does, the title, one muted line, and its age or a pin.
// What else can be done with the chat is on a long press.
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

    // Answered in a sheet over the list, but not for the chat that is on screen beside it.
    fun answers(e: SessionEntry) = !hub.readOnly && e.chat.id != shown && e.chat.asked != null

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
        val pinned = e.pinned && mark != ChatState.Needs
        ItemRow(
            e.chat.title.ifBlank { UNTITLED },
            { open(e) },
            sign?.let { RowLead.Sign(it) } ?: RowLead.Blank,
            line = if (opening.value == e.chat.id) "Opening" else line,
            time = if (timed && !pinned && e.at > 0) rowAge(e.at, System.currentTimeMillis()) else null,
            selected = e.chat.id == shown,
            start = pinSwipe(e),
            end = archiveSwipe(e),
            trailing = if (pinned) ({ RowIcon("pinned", "Pinned") }) else null
        ) { close -> MenuEntries(stateEntries(e) + chatEntries(e), close) }
    }

    private fun pinSwipe(e: SessionEntry): RowSwipe? {
        val id = e.sessionId?.takeIf { !hub.readOnly && !e.build } ?: return null
        return RowSwipe(if (e.pinned) "Unpin" else "Pin", if (e.pinned) "pinned" else "pin") {
            hub.pin(id, !e.pinned, undo = true)
        }
    }

    private fun archiveSwipe(e: SessionEntry): RowSwipe? {
        val id = e.sessionId?.takeIf { !hub.readOnly && !e.build && !e.busy } ?: return null
        return RowSwipe("Archive", "archive") { dialogs.shown = SessionDialog.Archive(id, e.chat.title) }
    }

    // What the chat's state asks for.
    private fun stateEntries(e: SessionEntry): List<MenuEntry> {
        val builds = e.sessionId?.takeIf { e.hasBuilds(live) }
        val answer = MenuEntry("Answer", "comment") { dialogs.shown = SessionDialog.Answer(e.chat.id) }
        val retry = MenuEntry("Retry", "refresh") {
            hub.open(e.chat.id)
            hub.retryTurn(e.chat.id)
        }
        return listOfNotNull(
            answer.takeIf { answers(e) },
            retry.takeIf { e.open && e.chat.failed && !hub.readOnly },
            MenuEntry("Resume", "play") { hub.resume(e.chat.id) }.takeIf { e.chat.stalled },
            builds?.let { MenuEntry("Builds", "layers") { dialogs.shown = SessionDialog.Builds(it) } }
        )
    }

    // What every chat has. A build is pinned and archived with the chat that started it.
    private fun chatEntries(e: SessionEntry): List<MenuEntry> {
        val id = e.sessionId
        val close = MenuEntry("Close chat", "close") {
            if (e.busy) dialogs.shown = SessionDialog.Close(e.chat) else hub.closeChat(e.chat.id)
        }
        val new = MenuEntry("New chat in ${e.place}", "add") { dialogs.shown = SessionDialog.New(e.project) }
        val archive = id?.takeUnless { e.build }?.let {
            MenuEntry("Archive", "archive", danger = true) {
                dialogs.shown = SessionDialog.Archive(it, e.chat.title)
            }
        }
        return markEntries(e) + listOfNotNull(new, close.takeIf { e.open }, archive)
    }

    private fun markEntries(e: SessionEntry): List<MenuEntry> {
        val id = e.sessionId ?: return emptyList()
        val quiet = id in chats.muted
        val pin = MenuEntry(if (e.pinned) "Unpin" else "Pin", if (e.pinned) "pinned" else "pin") {
            hub.pin(id, !e.pinned)
        }
        return listOfNotNull(
            pin.takeUnless { e.build },
            MenuEntry("Rename", "edit") {
                dialogs.shown = SessionDialog.Rename(id, e.row?.title?.ifBlank { null } ?: e.chat.title)
            },
            MenuEntry("Mark as unread", "mail") { hub.markUnread(id) }
                .takeIf { e.state == null && e.chat.id != shown },
            MenuEntry(if (quiet) "Unmute" else "Mute", if (quiet) "bell" else "bell-slash") {
                hub.setMuted(id, !quiet)
            }
        )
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
private fun RowIcon(name: String, says: String) = AvIcon(name, says, Tokens.iconSm, tint = av.fgMuted)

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
        SessionRows(hub, SessionChats(live, ws, muted, shown), dialogs, scope, opening) { open.value() }
    }
}

// The age at the end of a row in the muted mono style: "now", "49m", "3h" (web RowAge).
@Composable
internal fun RowAge(t: Long) = Text(rowAge(t, System.currentTimeMillis()), style = rowAgeStyle(), color = av.fgMuted)

@Composable
internal fun rowAgeStyle() = Mono.copy(fontSize = Type.meta.fontSize, lineHeight = Type.meta.lineHeight)
