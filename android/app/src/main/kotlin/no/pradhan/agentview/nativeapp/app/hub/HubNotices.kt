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
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.MUTED_ALL_KEY
import no.pradhan.agentview.nativeapp.app.Notice
import no.pradhan.agentview.nativeapp.app.NoticeKind
import no.pradhan.agentview.nativeapp.app.RUNNING_TIMEOUT_MS
import no.pradhan.agentview.nativeapp.app.buildAsk
import no.pradhan.agentview.nativeapp.app.macName
import no.pradhan.agentview.nativeapp.app.minuteOfDay
import no.pradhan.agentview.nativeapp.app.noticeAsk
import no.pradhan.agentview.nativeapp.app.notices
import no.pradhan.agentview.nativeapp.app.push.Way
import no.pradhan.agentview.nativeapp.app.push.noticeLogOf
import no.pradhan.agentview.nativeapp.app.pushedChatLink
import no.pradhan.agentview.nativeapp.app.quietWindow
import no.pradhan.agentview.nativeapp.app.runNotices
import no.pradhan.agentview.nativeapp.app.silentNotice
import no.pradhan.agentview.nativeapp.chat.runningText
import no.pradhan.agentview.nativeapp.net.Api
import no.pradhan.agentview.nativeapp.net.BuildApi
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.sessions.mutedIds
import no.pradhan.agentview.nativeapp.ui.UNTITLED

private const val LINK_GRACE_MS = 60_000L
private const val REPOSTS_PER_TIMEOUT = 3

data class RunningNote(
    val chatId: String,
    val title: String,
    val text: String,
    val since: Long,
    val pending: Int,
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

// What the running notes last posted.
private class RunningPosts {
    var since = emptyMap<String, Long>()

    // Null until the first pass, which also clears notes a killed process left behind.
    var shown: List<RunningNote>? = null
    var postedAt = 0L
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

private fun Hub.postRunning(posts: RunningPosts, live: List<LiveChat>?) {
    val now = System.currentTimeMillis()
    val notes = if (live == null) emptyList() else runningNotes(live, posts.since, now)
    posts.since = notes.associate { it.chatId to it.since }
    // Notes time out so a dead process cannot leave them up; re-posting re-arms the timeout.
    if (!repostRunning(notes, posts.shown, posts.postedAt, now)) return
    notifier.running(notes, origin.value)
    posts.shown = notes
    posts.postedAt = now
}

// It keeps the Mac it came from, which is not always the one in use when a button is pressed.
private fun Hub.fromHere(n: Notice): Notice {
    val mac = origin.value
    val chat = store.state.value.live.firstOrNull { it.id == n.chatId }
    return n.copy(
        origin = mac,
        mac = macName(knownMacs(), mac),
        chat = chat?.title.orEmpty().takeIf { !n.run }.orEmpty(),
        link = pushedChatLink(n.chatId, chat?.sessionId.orEmpty(), mac)
    )
}

internal fun Hub.notify(notice: Notice) {
    val n = fromHere(notice)
    val from = Api({ n.origin }, client)
    val engine = n.run && store.state.value.runs.any { it.id == n.runId && it.engine }
    if (n.kind != NoticeKind.Approval || (n.run && !engine)) return postOnce(n)
    viewModelScope.launch {
        postOnce(withContext(Dispatchers.IO) { if (engine) buildAsk(BuildApi(from), n) else noticeAsk(from, n) })
    }
}

private fun Hub.postOnce(n: Notice) {
    if (!noticeLogOf(app).first(Way.Stream, n)) return
    notifier.post(n, silentNotice(n, minuteOfDay(), quietWindow(quietHours.value)))
}

// The muted chats with the ones in their rows, for a push that arrives with the app closed.
internal fun Hub.keepMuted() {
    viewModelScope.launch {
        combine(muted, workspace.map { it.saved }.distinctUntilChanged()) { ids, saved ->
            mutedIds(ids, saved).takeIf { saved.isNotEmpty() }
        }.filterNotNull().distinctUntilChanged().collect { prefs.edit().putStringSet(MUTED_ALL_KEY, it).apply() }
    }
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
