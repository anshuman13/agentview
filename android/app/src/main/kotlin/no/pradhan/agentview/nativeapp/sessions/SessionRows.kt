package no.pradhan.agentview.nativeapp.sessions

import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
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
import no.pradhan.agentview.nativeapp.chat.chats.workLine
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.asked
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.RowSwipe
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.ui.stateLine

// What the rows are drawn from; shown is the chat on screen beside them.
class SessionChats(val live: List<LiveChat>, val ws: Workspace, val muted: Set<String>, val shown: String?)

// A chat's row on Sessions and on its search page: the ring, the title, one muted line that ends with the project, and
// its age. What else can be done with the chat is on a long press.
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

    // Answered in a sheet over the list, but not for the chat that is on screen beside it.
    fun answers(e: SessionEntry) = !hub.readOnly && e.chat.id != shown && e.chat.asked != null

    @Composable
    fun Row(e: SessionEntry, modifier: Modifier = Modifier, line: CharSequence = rowLine(e)) {
        val at = e.at.takeIf { e.state != ChatState.Running && it > 0 }
        ItemRow(
            e.chat.title.ifBlank { UNTITLED },
            { open(e) },
            e.state?.let { RowLead.Ring(it.ring()) } ?: RowLead.Blank,
            modifier,
            line = line,
            time = at?.let { rowAge(it, System.currentTimeMillis()) },
            selected = e.chat.id == shown,
            start = pinSwipe(e),
            end = archiveSwipe(e)
        ) { close ->
            StateItems(e, close)
            ChatItems(e, close)
        }
    }

    @Composable
    private fun rowLine(e: SessionEntry): CharSequence {
        val scale = LocalDensity.current.fontScale
        return when (e.state) {
            ChatState.Needs -> metaLine(shortLine(e.chat.askText(), scale).ifEmpty { "Needs you" }, e.place)
            ChatState.Failed -> stateLine("Failed", av.err, e.place)
            ChatState.Done -> metaLine(shortLine(e.chat.last.orEmpty(), scale), e.place)
            ChatState.Running -> metaLine(shortLine(e.chat.workLine(), scale).takeIf { it != WORKING }, e.place)
            null -> metaLine(note(e), e.place)
        }
    }

    // At most one thing about a quiet chat.
    private fun note(e: SessionEntry): String? {
        val run = e.chat.run?.takeIf { it.state != "done" }
        return when {
            opening.value == e.chat.id -> "Opening"
            e.chat.stalled -> "No activity for 10 min"
            e.chat.failed -> "Failed"
            e.row?.missing == true -> "Folder missing"
            run?.state == "paused" -> "Paused"
            run?.nextAt != null -> "Next at ${clock(run.nextAt)}"
            e.pinned -> "Pinned"
            e.sessionId in chats.muted -> "Muted"
            else -> null
        }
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
    @Composable
    private fun StateItems(e: SessionEntry, close: () -> Unit) {
        if (answers(e)) Item("Answer", "comment", close) { dialogs.shown = SessionDialog.Answer(e.chat.id) }
        if (e.open && e.chat.failed && !hub.readOnly) {
            Item("Retry", "refresh", close) {
                hub.open(e.chat.id)
                hub.retryTurn(e.chat.id)
            }
        }
        if (e.chat.stalled) Item("Resume", "play", close) { hub.resume(e.chat.id) }
        val id = e.sessionId?.takeIf { e.hasBuilds(live) }
        if (id != null) Item("Builds", "layers", close) { dialogs.shown = SessionDialog.Builds(id) }
        Item("New chat in ${e.place}", "add", close) { dialogs.shown = SessionDialog.New(e.project) }
    }

    // What every chat has. A build is pinned and archived with the chat that started it.
    @Composable
    private fun ChatItems(e: SessionEntry, close: () -> Unit) {
        val id = e.sessionId
        if (id != null) MarkItems(e, id, close)
        if (e.open) {
            Item("Close chat", "close", close) {
                if (e.busy) dialogs.shown = SessionDialog.Close(e.chat) else hub.closeChat(e.chat.id)
            }
        }
        if (id != null && !e.build) {
            MenuSeparator()
            Item("Archive", "archive", close, danger = true) {
                dialogs.shown = SessionDialog.Archive(id, e.chat.title)
            }
        }
    }

    @Composable
    private fun MarkItems(e: SessionEntry, id: String, close: () -> Unit) {
        val quiet = id in chats.muted
        if (!e.build) {
            Item(if (e.pinned) "Unpin" else "Pin", if (e.pinned) "pinned" else "pin", close) { hub.pin(id, !e.pinned) }
        }
        if (e.state == null && e.chat.id != shown) {
            Item("Mark as unread", "mail", close) { hub.markUnread(id) }
        }
        Item(if (quiet) "Unmute" else "Mute", if (quiet) "bell" else "bell-slash", close) { hub.setMuted(id, !quiet) }
        Item("Rename", "edit", close) {
            dialogs.shown = SessionDialog.Rename(id, e.row?.title?.ifBlank { null } ?: e.chat.title)
        }
    }

    @Composable
    private fun Item(text: String, icon: String, close: () -> Unit, danger: Boolean = false, run: () -> Unit) =
        MenuItem(text, icon, {
            close()
            run()
        }, danger = danger)
}

private const val WORKING = "Working"

fun ChatState.ring() = when (this) {
    ChatState.Needs -> RingState.NeedsYou
    ChatState.Running -> RingState.Working
    ChatState.Done -> RingState.Ready
    ChatState.Failed -> RingState.Task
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
        SessionRows(hub, SessionChats(live, ws, muted, shown), dialogs, scope, opening) { open.value() }
    }
}

// The age at the end of a row in the muted mono style: "now", "49m", "3h" (web RowAge).
@Composable
internal fun RowAge(t: Long) = Text(rowAge(t, System.currentTimeMillis()), style = rowAgeStyle(), color = av.fgMuted)

@Composable
internal fun rowAgeStyle() = Mono.copy(fontSize = Type.meta.fontSize, lineHeight = Type.meta.lineHeight)
