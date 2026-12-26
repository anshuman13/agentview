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
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import kotlinx.serialization.encodeToString
import no.pradhan.agentview.nativeapp.MainActivity
import no.pradhan.agentview.nativeapp.NoticeReceiver
import no.pradhan.agentview.nativeapp.R
import no.pradhan.agentview.nativeapp.app.hub.RunningNote
import no.pradhan.agentview.nativeapp.app.hub.answer
import no.pradhan.agentview.nativeapp.app.hub.notify
import no.pradhan.agentview.nativeapp.app.hub.permission
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.protocolJson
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
const val EXTRA_CHANNEL = "channel"
const val EXTRA_READONLY = "readonly"
const val EXTRA_ANSWER = "answer"
const val ANSWER_LABEL_MAX = 20
const val KEY_REPLY = "reply"
const val EXTRA_ORIGIN = "origin"
const val EXTRA_LINK = "link"
const val EXTRA_URL = "url"

// The Notice a button answers, as JSON.
const val EXTRA_NOTICE = "notice"

// The muted chats with the ones in their rows.
const val MUTED_ALL_KEY = "mutedAll"

private const val MORDIN_TAG = "mordin"
private const val KEPT_TAG = "kept"
private const val ASKS = "asks"

// Notification.FLAG_LIFETIME_EXTENDED_BY_DIRECT_REPLY, which the SDK hides.
private const val REPLIED = 1 shl 16

// Shorter, and the timeout can come before Android has replaced the notification.
private const val REPLIED_MS = 500L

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

    private fun builder(channel: String) = NotificationCompat.Builder(app, channel)
        .setSmallIcon(R.drawable.ic_notify)
        .setColor(ContextCompat.getColor(app, R.color.notify))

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
        reply: Boolean = false,
        answer: String = "",
        origin: String = "",
        link: String = chatLink(chat),
        url: String = "",
        notice: Notice? = null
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
            ).putExtra(EXTRA_READONLY, AppState.readOnly)
            .putExtra(EXTRA_ORIGIN, origin).putExtra(EXTRA_LINK, link).putExtra(EXTRA_URL, url)
        if (notice != null) intent.putExtra(EXTRA_NOTICE, protocolJson.encodeToString(notice))
        val mutability = if (reply) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or mutability
        val builder = NotificationCompat.Action.Builder(
            0,
            label,
            PendingIntent.getBroadcast(app, (op + id + answer + url).hashCode(), intent, flags)
        )
        if (reply) builder.addRemoteInput(RemoteInput.Builder(KEY_REPLY).setLabel("Reply").build())
        return builder.build()
    }

    private fun Notice.tap() = link.ifEmpty { chatLink(chatId) }

    private fun Notice.button(op: String, label: String, answer: String = "", url: String = "") =
        action(
            op,
            chatId,
            noticeId(this),
            kind.channel,
            label,
            reply = op == NoticeOp.REPLY,
            answer = answer,
            origin = origin,
            link = tap(),
            url = url,
            notice = this
        )

    private fun buttons(n: Notice): List<NotificationCompat.Action> = buildList {
        val permission = n.ask == NoticeAsk.Permission
        if (permission) {
            // What does not show whole, or can't be undone, is read in its chat first.
            val open = NotificationCompat.Action.Builder(0, "Open", open(n.tap(), noticeId(n)))
            add(if (n.allow) n.button(NoticeOp.ALLOW, "Allow") else open.build())
            add(n.button(NoticeOp.DENY, "Deny"))
        }
        val build = n.build
        if (build != null) {
            n.options.zip(build.answers) { label, a -> add(n.button(NoticeOp.BUILD, label, answer = a.text)) }
        } else if (n.options.size == 2) {
            n.options.forEach { add(n.button(NoticeOp.ANSWER, it.take(ANSWER_LABEL_MAX), answer = it)) }
        }
        if (n.ask == NoticeAsk.Question || (n.kind == NoticeKind.Finished && !n.run)) {
            add(n.button(NoticeOp.REPLY, "Reply"))
        }
        addAll(n.calls.map { n.callButton(it) })
    }

    private fun Notice.callButton(call: NoticeCall) =
        if (call.opens) opener(call) else button(NoticeOp.CALL, call.label, url = call.url)

    private fun opener(call: NoticeCall): NotificationCompat.Action {
        val view = Intent(Intent.ACTION_VIEW, Uri.parse(call.url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val tap = PendingIntent.getActivity(app, call.url.hashCode(), view, flags)
        return NotificationCompat.Action.Builder(0, call.label, tap).build()
    }

    @android.annotation.SuppressLint("MissingPermission")
    fun post(n: Notice, silent: Boolean = false) {
        if (!granted()) return
        val id = noticeId(n)
        val builder = builder(n.kind.channel)
            .setContentTitle(n.title)
            .setContentText(n.body)
            .setContentIntent(open(n.tap(), id))
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
        if (n.at > 0) builder.setWhen(n.at).setShowWhen(true)
        if (silent) builder.setSilent(true).setPriority(NotificationCompat.PRIORITY_LOW)
        n.about().takeIf { it.isNotEmpty() }?.let(builder::setSubText)
        if (n.detail.isNotEmpty()) builder.setStyle(NotificationCompat.BigTextStyle().bigText(n.detail))
        if (n.requestId.isNotEmpty()) builder.addExtras(Bundle().apply { putString(ASKS, n.chatId) })
        buttons(n).forEach(builder::addAction)
        manager.notify(if (n.mordin) MORDIN_TAG else null, id, builder.build())
    }

    // The requests of these chats are answered, so their notifications go.
    fun answered(chats: Set<String>) {
        if (chats.isEmpty()) return
        manager.activeNotifications.filter { it.notification.extras.getString(ASKS) in chats }
            .forEach { manager.cancel(it.tag, it.id) }
    }

    // The answer to a notification went out, or never will.
    fun answered(a: KeptAnswer, result: ActionResult) = a.notice.run {
        settle(noticeId(this), kind.channel, tap(), result, about(), a.said)
    }

    private fun quoted(text: String) = "\u201C$text\u201D"

    private fun aboutKept(a: KeptAnswer, title: String, text: String) = builder(a.notice.kind.channel)
        .setContentTitle(title)
        .setContentText(text)
        .setStyle(NotificationCompat.BigTextStyle().bigText(text))
        .setSubText(a.notice.about())
        .setContentIntent(open(a.notice.tap(), a.key.hashCode()))
        .setSilent(true)

    // Its Mac is away, so the answer waits. `tried` is when a tap on Retry did not reach it either.
    @android.annotation.SuppressLint("MissingPermission")
    fun kept(a: KeptAnswer, tried: Long? = null) {
        val n = a.notice
        if (tried == null) dismiss(noticeId(n))
        if (!granted()) return
        val said = quoted(a.said)
        val id = a.key.hashCode()
        val builder = if (tried == null) {
            val text = "${n.mac} is asleep or offline. $said is kept and goes out when it is back."
            aboutKept(a, "Your answer has not arrived", text)
        } else {
            val text = "Tried at ${clock(tried)}. $said goes out by itself when it is back."
            aboutKept(a, "${n.mac} does not answer yet", text)
        }
        listOf(NoticeOp.KEPT_RETRY to "Retry", NoticeOp.KEPT_BACK to "Take it back").forEach { (op, label) ->
            builder.addAction(action(op, n.chatId, id, n.kind.channel, label, answer = a.key))
        }
        manager.notify(KEPT_TAG, id, builder.build())
    }

    // A kept answer arrived, or its Mac would not have it.
    @android.annotation.SuppressLint("MissingPermission")
    fun settled(a: KeptAnswer, result: ActionResult) {
        val id = a.key.hashCode()
        manager.cancel(KEPT_TAG, id)
        val n = a.notice
        if (result != ActionResult.Sent) return settle(id, n.kind.channel, n.tap(), result, n.about(), a.said)
        if (!granted() || AppState.foreground) return
        val (title, text) = if (a.op == NoticeOp.STOP_REPLIES) {
            "Replying is stopped" to "Mordin sends no more replies in Slack."
        } else {
            "Your answer has arrived" to "${n.mac} is back, and the chat goes on."
        }
        manager.notify(id, aboutKept(a, title, text).setAutoCancel(true).build())
    }

    fun takenBack(a: KeptAnswer) {
        manager.cancel(KEPT_TAG, a.key.hashCode())
        post(a.notice, silent = true)
    }

    // After an action: the notification goes away, or shows why nothing was sent and the words that were not.
    @android.annotation.SuppressLint("MissingPermission")
    fun settle(
        id: Int,
        channel: String,
        link: String,
        result: ActionResult,
        about: String = "",
        said: String = ""
    ) {
        if (result == ActionResult.Sent) return dismiss(id)
        if (!granted()) return
        val builder = builder(channel)
            .setContentTitle(why(result))
            .setContentIntent(open(link, id))
            .setAutoCancel(true)
        if (about.isNotEmpty()) builder.setSubText(about)
        if (said.isNotEmpty()) {
            builder.setContentText(quoted(said)).setStyle(NotificationCompat.BigTextStyle().bigText(quoted(said)))
        }
        manager.notify(id, builder.build())
    }

    // Since Android 15 a notification you typed a reply in ignores cancel until it is posted again. The timeout then
    // removes it.
    @android.annotation.SuppressLint("MissingPermission")
    private fun dismiss(id: Int) {
        val replied = manager.activeNotifications.firstOrNull {
            it.id == id && it.tag == null && it.notification.flags and REPLIED != 0
        }
        if (replied == null || !granted()) return manager.cancel(id)
        val again = NotificationCompat.Builder(app, replied.notification).setSilent(true).setTimeoutAfter(REPLIED_MS)
        manager.notify(id, again.build())
    }

    private fun why(result: ActionResult) = if (result is ActionResult.Failed) result.text else READ_ONLY_SENT

    // The same for a button of Mordin's. A failure keeps the title and the buttons, so it can be tried again.
    @android.annotation.SuppressLint("MissingPermission")
    fun settleCall(id: Int, channel: String, link: String, result: ActionResult) {
        val shown = manager.activeNotifications.filter { it.id == id }
        if (result == ActionResult.Sent) return shown.forEach { manager.cancel(it.tag, id) }
        val was = shown.firstOrNull()
        if (was == null || !granted()) return settle(id, channel, link, result)
        val builder = NotificationCompat.Builder(app, was.notification)
            .setContentText(why(result))
            .setStyle(NotificationCompat.BigTextStyle().bigText(why(result)))
            .setOnlyAlertOnce(true)
        manager.notify(was.tag, id, builder.build())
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
        val builder = builder(NoticeKind.Approval.channel)
            .setContentTitle("Set alarm $time")
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
        if (label.isNotEmpty()) builder.setContentText(label)
        manager.notify(id, builder.build())
    }

    // When the app opens. Mordin's stay, so a reminder keeps its buttons, and so do the
    // answers that wait for a Mac.
    fun clearChats() = manager.activeNotifications.filter {
        it.tag !in setOf(MORDIN_TAG, KEPT_TAG) && it.id != WAITING_ID &&
            !(it.notification.channelId == RUNNING_CHANNEL && it.isOngoing)
    }.forEach {
        manager.cancel(
            it.id
        )
    }

    private fun runningId(chat: String) = (RUNNING_CHANNEL + chat).hashCode()

    // One ongoing, silent notification per running chat: title, status, elapsed time and Stop. One that waits
    // for you has no buttons, since there is no room for what is asked.
    // Stop answers under its own id, so a failed one does not replace the notification.
    @android.annotation.SuppressLint("MissingPermission")
    fun running(notes: List<RunningNote>, origin: String) {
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
            val builder = builder(RUNNING_CHANNEL)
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
            if (!AppState.readOnly && n.pending == 0) {
                builder.addAction(action(NoticeOp.STOP, n.chatId, id + 1, RUNNING_CHANNEL, "Stop", origin = origin))
            }
            manager.notify(id, builder.build())
        }
    }

    // AND-11: one quiet notice while the background stream has been down too long to deliver notifications.
    @android.annotation.SuppressLint("MissingPermission")
    fun paused(show: Boolean) {
        if (!show || !granted()) return manager.cancel(PAUSED_ID)
        val builder = builder(RUNNING_CHANNEL)
            .setContentTitle("Notifications paused: not connected to Mekk")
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
        val built = builder(WAITING_CHANNEL)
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
