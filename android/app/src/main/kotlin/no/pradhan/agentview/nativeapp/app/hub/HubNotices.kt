package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.Notice
import no.pradhan.agentview.nativeapp.app.NoticeKind
import no.pradhan.agentview.nativeapp.app.RUNNING_TIMEOUT_MS
import no.pradhan.agentview.nativeapp.app.noticeAsk
import no.pradhan.agentview.nativeapp.app.quietWindow
import no.pradhan.agentview.nativeapp.app.silentNotice
import no.pradhan.agentview.nativeapp.app.text
import no.pradhan.agentview.nativeapp.chat.runningText
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import java.time.LocalTime

private const val LINK_GRACE_MS = 60_000L
private const val MINUTES_PER_HOUR = 60
private const val REPOSTS_PER_TIMEOUT = 3

data class RunningNote(
    val chatId: String,
    val title: String,
    val text: String,
    val since: Long,
    val pending: Int,
    val permissionId: String = "",
)

// The ongoing notification per running chat; a chat counts from the first list that showed it running.
fun runningNotes(live: List<LiveChat>, was: Map<String, Long>, now: Long): List<RunningNote> = live.filter {
    it.running
}.map {
    RunningNote(it.id, it.title.ifBlank { UNTITLED }, runningText(it), was[it.id] ?: now, it.pending)
}

// Running notes post again when they change, or before the notification timeout clears an unchanged set.
fun repostRunning(
    notes: List<RunningNote>,
    shown: List<RunningNote>?,
    postedAt: Long,
    now: Long
) = notes != shown || now - postedAt >= RUNNING_TIMEOUT_MS / REPOSTS_PER_TIMEOUT

// The known permission id of a waiting chat, while its request count is the one it was fetched for.
fun knownAsk(asks: Map<String, Pair<Int, String>>, n: RunningNote): String? = asks[n.chatId]?.takeIf {
    it.first == n.pending
}?.second

// Drops the permission ids of chats no longer waiting.
fun keptAsks(asks: Map<String, Pair<Int, String>>, notes: List<RunningNote>) = asks.filterKeys { id ->
    notes.any {
        it.chatId == id && it.pending > 0
    }
}

// What the running notes last posted; the open permission id per chat is fetched again only when its count changes.
private class RunningPosts {
    var since = emptyMap<String, Long>()

    // Null until the first pass, which also clears notes a killed process left behind.
    var shown: List<RunningNote>? = null
    var postedAt = 0L
    var asks = emptyMap<String, Pair<Int, String>>()
}

// One ongoing notification per running chat, with Allow and Deny while it waits on a permission.
internal fun Hub.watchRunning() {
    val posts = RunningPosts()
    viewModelScope.launch(Dispatchers.Default) {
        // A link down for a minute clears the notes, so they do not claim a chat runs when nothing is known.
        val linkUp = _connected.transformLatest { up ->
            if (!up) delay(LINK_GRACE_MS)
            emit(up)
        }.distinctUntilChanged()
        combine(
            store.state.map { it.live }.distinctUntilChanged(),
            liveLoaded,
            notifyOn,
            granted,
            linkUp
        ) { live, loaded, on, ok, up -> live.takeIf { listOf(loaded, on, ok, up).all { it } } }
            .collectLatest { live -> postRunning(posts, live) }
    }
}

private suspend fun Hub.postRunning(posts: RunningPosts, live: List<LiveChat>?) {
    val now = System.currentTimeMillis()
    val notes = if (live == null) emptyList() else runningNotes(live, posts.since, now)
    posts.since = notes.associate { it.chatId to it.since }
    // Notes time out so a dead process cannot leave them up; re-posting re-arms the timeout.
    if (!repostRunning(notes, posts.shown, posts.postedAt, now)) return
    posts.asks = keptAsks(posts.asks, notes)
    notifier.running(notes.map { n -> if (n.pending == 0) n else n.copy(permissionId = askOf(posts, n)) })
    posts.shown = notes
    posts.postedAt = now
}

private suspend fun Hub.askOf(posts: RunningPosts, n: RunningNote) = knownAsk(posts.asks, n) ?: withContext(
    Dispatchers.IO
) { noticeAsk(api, Notice(NoticeKind.Approval, n.chatId, n.title, n.text)) }.permissionId.also {
    posts.asks = posts.asks + (n.chatId to (n.pending to it))
}

// A permission notification gets Allow and Deny, a question one Reply; the kind is read from the chat first.
internal fun Hub.notify(n: Notice) {
    if (n.kind != NoticeKind.Approval) {
        val minute = LocalTime.now().let { it.hour * MINUTES_PER_HOUR + it.minute }
        return notifier.post(n, silentNotice(n.kind, minute, quietWindow(quietHours.value)))
    }
    viewModelScope.launch { notifier.post(withContext(Dispatchers.IO) { noticeAsk(api, n) }) }
}
