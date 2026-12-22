package no.pradhan.agentview.nativeapp.app

import android.Manifest
import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import no.pradhan.agentview.nativeapp.MainActivity
import no.pradhan.agentview.nativeapp.NoticeReceiver
import no.pradhan.agentview.nativeapp.R
import no.pradhan.agentview.nativeapp.app.hub.RunningNote
import no.pradhan.agentview.nativeapp.app.hub.answer
import no.pradhan.agentview.nativeapp.app.hub.notify
import no.pradhan.agentview.nativeapp.app.hub.permission
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.ui.plural

private const val WAITING_CHANNEL = "needs"
private const val WAITING_ID = 1
private const val RUNNING_CHANNEL = "running"
private const val ALARM_ID = "alarm"
private const val PAUSED_ID = 2
private const val OFF_KEY = "noticesOff"
private const val JOINED_KEY = "noticesJoined"
const val RUNNING_TIMEOUT_MS = 30 * 60_000L
const val EXTRA_CHAT = "chat"
const val EXTRA_NOTICE_ID = "noticeId"
const val EXTRA_REQUEST = "request"
const val EXTRA_CHANNEL = "channel"
const val EXTRA_READONLY = "readonly"
const val EXTRA_ANSWER = "answer"
const val ANSWER_LABEL_MAX = 20
const val KEY_REPLY = "reply"

// Every channel a kind has or had.
private val CHANNELS = NoticeKind.entries.map { it.channel }.toSet() + RUN_CHANNELS

// Notifications while the app is in the background and the ongoing list of chats that wait for
// you.
class Notifier(private val app: Application) {
    private val manager = NotificationManagerCompat.from(app)

    private val prefs = app.getSharedPreferences("agentview", 0)

    init {
        joinRuns()
        val off = noticesOff()
        NoticeKind.entries.filter { it.channel !in off }.forEach(::create)
        manager.createNotificationChannel(
            NotificationChannel(
                WAITING_CHANNEL,
                "Waiting chats",
                NotificationManager.IMPORTANCE_MIN
            ).apply { setShowBadge(true) }
        )
        manager.createNotificationChannel(
            NotificationChannel(
                RUNNING_CHANNEL,
                "Running chats",
                NotificationManager.IMPORTANCE_LOW
            ).apply { setSound(null, null) }
        )
    }

    private fun create(k: NoticeKind) {
        val importance = if (k == NoticeKind.Approval) {
            NotificationManager.IMPORTANCE_HIGH
        } else {
            NotificationManager.IMPORTANCE_DEFAULT
        }
        manager.createNotificationChannel(NotificationChannel(k.channel, k.label, importance))
    }

    // Once, when builds and routines lose the channels they had: a kind is on when any of its channels was. One the
    // user blocked in Android stays blocked, because only they can undo that.
    private fun joinRuns() {
        if (prefs.getBoolean(JOINED_KEY, false)) return
        val off = noticesOff()
        val blocked = CHANNELS.filter {
            manager.getNotificationChannel(it)?.importance == NotificationManager.IMPORTANCE_NONE
        }
        val on = kindsOf(CHANNELS - off - blocked.toSet())
        val now = (NoticeKind.entries - on).map { it.channel }.toSet()
        prefs.edit().putStringSet(OFF_KEY, now).putBoolean(JOINED_KEY, true).apply()
        RUN_CHANNELS.forEach { manager.deleteNotificationChannel(it) }
    }

    // The kinds switched off in Settings: they have no channel, so they stay away when the next start makes the others.
    // The one switch of older versions (notify) counts as all of them.
    private fun noticesOff(): Set<String> {
        if (!prefs.getBoolean("notify", true)) {
            val all = CHANNELS
            prefs.edit().putStringSet(OFF_KEY, all).remove("notify").apply()
        }
        return prefs.getStringSet(OFF_KEY, null)?.toSet().orEmpty()
    }

    // The kinds Android would show now. The channel is the only on or off there is.
    fun kindsOn(): Set<NoticeKind> = if (!granted()) {
        emptySet()
    } else {
        NoticeKind.entries.filter(::channelOn).toSet()
    }

    private fun channelOn(k: NoticeKind): Boolean {
        val channel = manager.getNotificationChannel(k.channel) ?: return false
        return channel.importance != NotificationManager.IMPORTANCE_NONE
    }

    // Off removes the channel, on brings it back with the sound the user gave it. False when the user blocked it in
    // Android's settings: only they can turn it on again, there.
    fun turn(k: NoticeKind, on: Boolean): Boolean {
        val off = noticesOff()
        prefs.edit().putStringSet(OFF_KEY, if (on) off - k.channel else off + k.channel).apply()
        if (on) create(k) else manager.deleteNotificationChannel(k.channel)
        return channelOn(k) == on
    }

    fun granted(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return manager.areNotificationsEnabled()
        val state = ContextCompat.checkSelfPermission(app, Manifest.permission.POST_NOTIFICATIONS)
        return state == PackageManager.PERMISSION_GRANTED
    }

    private fun open(link: String, code: Int): PendingIntent {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link), app, MainActivity::class.java)
        return PendingIntent.getActivity(
            app,
            code,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
    }

    private fun action(
        op: String,
        chat: String,
        id: Int,
        channel: String,
        label: String,
        requestId: String = "",
        reply: Boolean = false,
        answer: String = ""
    ): NotificationCompat.Action {
        val intent = Intent(op).setClass(app, NoticeReceiver::class.java)
            .putExtra(
                EXTRA_ANSWER,
                answer
            ).putExtra(
                EXTRA_CHAT,
                chat
            ).putExtra(
                EXTRA_NOTICE_ID,
                id
            ).putExtra(
                EXTRA_CHANNEL,
                channel
            ).putExtra(EXTRA_REQUEST, requestId).putExtra(EXTRA_READONLY, AppState.readOnly)
        val mutability = if (reply) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or mutability
        val builder = NotificationCompat.Action.Builder(
            0,
            label,
            PendingIntent.getBroadcast(app, (op + id + answer).hashCode(), intent, flags)
        )
        if (reply) builder.addRemoteInput(RemoteInput.Builder(KEY_REPLY).setLabel("Reply").build())
        return builder.build()
    }

    @android.annotation.SuppressLint("MissingPermission")
    fun post(n: Notice, silent: Boolean = false) {
        if (!granted()) return
        val id = noticeId(n)
        val builder = NotificationCompat.Builder(app, n.kind.channel)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(n.title)
            .setContentText(n.body)
            .setContentIntent(open(noticeLink(n), id))
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
        if (silent) builder.setSilent(true).setPriority(NotificationCompat.PRIORITY_LOW)
        if (n.sub.isNotEmpty()) builder.setSubText(n.sub)
        if (n.detail.isNotEmpty()) builder.setStyle(NotificationCompat.BigTextStyle().bigText(n.detail))
        val replies = n.ask == NoticeAsk.Question || (n.kind == NoticeKind.Finished && !n.run)
        if (n.ask == NoticeAsk.Permission) {
            builder.addAction(action(NoticeOp.ALLOW, n.chatId, id, n.kind.channel, "Allow", n.permissionId))
            builder.addAction(action(NoticeOp.DENY, n.chatId, id, n.kind.channel, "Deny", n.permissionId))
        }
        if (n.options.size == 2) {
            n.options.forEach {
                builder.addAction(
                    action(
                        NoticeOp.ANSWER,
                        n.chatId,
                        id,
                        n.kind.channel,
                        it.take(ANSWER_LABEL_MAX),
                        n.questionId,
                        answer = it
                    )
                )
            }
        }
        if (replies) builder.addAction(action(NoticeOp.REPLY, n.chatId, id, n.kind.channel, "Reply", reply = true))
        manager.notify(id, builder.build())
    }

    // After an action: the notification goes away, or shows why nothing was sent.
    @android.annotation.SuppressLint("MissingPermission")
    fun settle(id: Int, channel: String, chat: String, result: ActionResult) {
        when (result) {
            ActionResult.Sent -> manager.cancel(id)
            else -> {
                if (!granted()) return
                val text = if (result is ActionResult.Failed) result.text else READ_ONLY_SENT
                manager.notify(
                    id,
                    NotificationCompat.Builder(
                        app,
                        channel
                    ).setSmallIcon(
                        R.drawable.ic_notify
                    ).setContentTitle(text).setContentIntent(open(chatLink(chat), id)).setAutoCancel(true).build()
                )
            }
        }
    }

    // The Set alarm notification of a phone_alarm that arrived with the app in the background; a tap fires the alarm
    // intent.
    @android.annotation.SuppressLint("MissingPermission")
    fun alarm(id: String, time: String, label: String, intent: Intent) {
        if (!granted()) return
        val id = (ALARM_ID + id).hashCode()
        val tap = PendingIntent.getActivity(
            app,
            id,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val builder = NotificationCompat.Builder(app, NoticeKind.Approval.channel)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle("Set alarm $time")
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
        if (label.isNotEmpty()) builder.setContentText(label)
        manager.notify(id, builder.build())
    }

    fun clearChats() = manager.activeNotifications.filter {
        it.id != WAITING_ID && !(it.notification.channelId == RUNNING_CHANNEL && it.isOngoing)
    }.forEach {
        manager.cancel(
            it.id
        )
    }

    private fun runningId(chat: String) = (RUNNING_CHANNEL + chat).hashCode()

    // One ongoing, silent notification per running chat: title, status, elapsed time and Stop, or Allow and Deny for a
    // permission request.
    // The actions answer under their own id, so a failed one does not replace the notification.
    @android.annotation.SuppressLint("MissingPermission")
    fun running(notes: List<RunningNote>) {
        val active = if (granted()) notes else emptyList()
        val keep = active.map { runningId(it.chatId) }.toSet()
        manager.activeNotifications.filter {
            it.notification.channelId == RUNNING_CHANNEL && it.isOngoing && it.id !in keep
        }.forEach {
            manager.cancel(
                it.id
            )
        }
        active.forEach { n ->
            val id = runningId(n.chatId)
            val builder = NotificationCompat.Builder(app, RUNNING_CHANNEL)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(n.title)
                .setContentText(if (n.pending > 0) "Needs you" else n.text)
                .setWhen(n.since)
                .setUsesChronometer(true)
                .setOngoing(true)
                .setTimeoutAfter(RUNNING_TIMEOUT_MS)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                .setContentIntent(open(chatLink(n.chatId), id))
            if (!AppState.readOnly) {
                val reply = id + 1
                when {
                    n.permissionId.isNotEmpty() -> {
                        builder.addAction(
                            action(NoticeOp.ALLOW, n.chatId, reply, RUNNING_CHANNEL, "Allow", n.permissionId)
                        )
                        builder.addAction(
                            action(NoticeOp.DENY, n.chatId, reply, RUNNING_CHANNEL, "Deny", n.permissionId)
                        )
                    }
                    n.pending == 0 -> builder.addAction(action(NoticeOp.STOP, n.chatId, reply, RUNNING_CHANNEL, "Stop"))
                }
            }
            manager.notify(id, builder.build())
        }
    }

    // AND-11: one quiet notice while the background stream has been down too long to deliver notifications.
    @android.annotation.SuppressLint("MissingPermission")
    fun paused(show: Boolean) {
        if (!show || !granted()) return manager.cancel(PAUSED_ID)
        val builder = NotificationCompat.Builder(app, RUNNING_CHANNEL)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle("Notifications paused: not connected to AgentView")
            .setSilent(true)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setContentIntent(open(SESSIONS_LINK, PAUSED_ID))
        manager.notify(PAUSED_ID, builder.build())
    }

    // One ongoing, silent list of the chats that wait for you; the launcher shows its count on the app icon.
    @android.annotation.SuppressLint("MissingPermission")
    fun waiting(snap: WaitingSnapshot) {
        if (snap.total == 0 || !granted()) {
            manager.cancel(WAITING_ID)
            return
        }
        val text = "${plural(snap.total, "chat")} waiting"
        val style = NotificationCompat.InboxStyle().setBigContentTitle("Needs you").setSummaryText(text)
        snap.lines.forEach { style.addLine(it.text()) }
        val built = NotificationCompat.Builder(app, WAITING_CHANNEL)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle("Needs you")
            .setContentText(text)
            .setStyle(style)
            .setNumber(snap.total)
            .setBadgeIconType(NotificationCompat.BADGE_ICON_NONE)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(open(SESSIONS_LINK, WAITING_ID))
            .build()
        manager.notify(WAITING_ID, built)
    }
}
