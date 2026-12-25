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
import androidx.compose.ui.text.buildAnnotatedString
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
import no.pradhan.agentview.nativeapp.chat.later.laterRow
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.asked
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.MenuEntries
import no.pradhan.agentview.nativeapp.ui.MenuEntry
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

    fun answerNow(e: SessionEntry) {
        hub.store.answerNow(e.chat.id)
        open(e)
    }

    // Answered in a sheet over the list, but not for the chat that is on screen beside it.
    fun answers(e: SessionEntry) = !hub.readOnly && e.chat.id != shown && e.chat.asked != null

    @Composable
    fun Row(e: SessionEntry, modifier: Modifier = Modifier, line: CharSequence = rowLine(e)) =
        ChatRow(e, line, modifier)

    // Under the heading of its project: a second line only while it works, waits, has builds or is of another repo.
    @Composable
    fun ProjectRow(e: SessionEntry, project: String, modifier: Modifier = Modifier) {
        val place = e.place.takeIf { e.project != project }
        val builds = e.buildsLine()
        val said = if (e.state == ChatState.Done) "" else said(e, whole = place == null && builds == null)
        ChatRow(e, joined(joined(said, builds), place), modifier)
    }

    @Composable
    private fun ChatRow(e: SessionEntry, line: CharSequence, modifier: Modifier = Modifier) {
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
        ) { close -> MenuEntries(stateEntries(e) + chatEntries(e), close) }
    }

    @Composable
    private fun rowLine(e: SessionEntry): CharSequence = joined(said(e), e.place)

    private fun joined(line: CharSequence, place: String?): CharSequence = when {
        place == null -> line
        line.isEmpty() -> place
        else -> buildAnnotatedString {
            append(line)
            append(" · $place")
        }
    }

    // What a chat's state has to say, cut to leave room for the project unless it is whole.
    @Composable
    private fun said(e: SessionEntry, whole: Boolean = false): CharSequence {
        val scale = if (whole) 0f else LocalDensity.current.fontScale
        return when (e.state) {
            ChatState.Needs -> shortLine(e.chat.askText(), scale).ifEmpty { "Needs you" }
            ChatState.Later -> laterRow(e.chat.later ?: 0, System.currentTimeMillis())
            ChatState.Failed -> stateLine("Failed", av.err)
            ChatState.Done -> shortLine(e.chat.last.orEmpty(), scale)
            ChatState.Running -> shortLine(e.chat.workLine(), scale).takeIf { it != WORKING }.orEmpty()
            null -> note(e).orEmpty()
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

private const val WORKING = "Working"

fun ChatState.ring() = when (this) {
    ChatState.Needs -> RingState.NeedsYou
    ChatState.Running -> RingState.Working
    ChatState.Done -> RingState.Ready
    ChatState.Later, ChatState.Failed -> RingState.Task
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
