package no.pradhan.agentview.nativeapp.app.hub

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import androidx.core.content.ContextCompat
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
import no.pradhan.agentview.nativeapp.app.notices
import no.pradhan.agentview.nativeapp.app.quietWindow
import no.pradhan.agentview.nativeapp.app.runNotices
import no.pradhan.agentview.nativeapp.app.runningAsk
import no.pradhan.agentview.nativeapp.app.silentNotice
import no.pradhan.agentview.nativeapp.app.text
import no.pradhan.agentview.nativeapp.chat.runningText
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.sessions.mutedIds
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

fun runningNotes(live: List<LiveChat>, was: Map<String, Long>, now: Long): List<RunningNote> = live.filter {
    it.running
}.map {
    RunningNote(it.id, it.title.ifBlank { UNTITLED }, runningText(it), was[it.id] ?: now, it.pending)
}

fun repostRunning(
    notes: List<RunningNote>,
    shown: List<RunningNote>?,
    postedAt: Long,
    now: Long
) = notes != shown || now - postedAt >= RUNNING_TIMEOUT_MS / REPOSTS_PER_TIMEOUT

fun knownAsk(asks: Map<String, Pair<Int, String>>, n: RunningNote): String? = asks[n.chatId]?.takeIf {
    it.first == n.pending
}?.second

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
) { runningAsk(noticeAsk(api, Notice(NoticeKind.Approval, n.chatId, n.title, n.text))) }.also {
    posts.asks = posts.asks + (n.chatId to (n.pending to it))
}

internal fun Hub.notify(n: Notice) {
    if (n.kind != NoticeKind.Approval) {
        val minute = LocalTime.now().let { it.hour * MINUTES_PER_HOUR + it.minute }
        return notifier.post(n, silentNotice(n, minute, quietWindow(quietHours.value)))
    }
    viewModelScope.launch { notifier.post(withContext(Dispatchers.IO) { noticeAsk(api, n) }) }
}

// What a message from the server gives to notify about, of the kinds that are on. Reads the state before it applies.
internal fun Hub.noticesFor(m: ServerMessage): List<Notice> {
    val was = store.state.value
    val silenced = mutedIds(muted.value, workspace.value.saved)
    val all = when (m) {
        is ServerMessage.Live -> notices(was.live, m.chats, silenced)
        is ServerMessage.Runs -> runNotices(was.runs, m.runs, was.live, silenced)
        else -> emptyList()
    }
    return all.filter { it.kind in noticesOn.value }
}

// Reads the switches from Android again: when the app opens, and while it is open when Android says one changed.
fun Hub.refreshNotices() {
    granted.value = notifier.granted()
    noticesOn.value = notifier.kindsOn()
    notifyOn.value = noticesOn.value.isNotEmpty()
}

// False when only Android's page for the kind can turn it on. Without the permission Android asks for that first.
fun Hub.setNotice(kind: NoticeKind, on: Boolean): Boolean {
    val done = notifier.turn(kind, on)
    refreshNotices()
    if (on && !granted.value) return wantsPermission.tryEmit(Unit)
    return done
}

internal fun Hub.watchChannels() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return
    val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = refreshNotices()
    }
    val changes = IntentFilter(NotificationManager.ACTION_NOTIFICATION_CHANNEL_BLOCK_STATE_CHANGED)
    changes.addAction(NotificationManager.ACTION_APP_BLOCK_STATE_CHANGED)
    ContextCompat.registerReceiver(app, receiver, changes, ContextCompat.RECEIVER_NOT_EXPORTED)
    addCloseable { app.unregisterReceiver(receiver) }
}
