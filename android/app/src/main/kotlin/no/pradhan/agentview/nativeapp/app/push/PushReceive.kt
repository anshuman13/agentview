package no.pradhan.agentview.nativeapp.app.push

import android.app.Application
import no.pradhan.agentview.nativeapp.app.AppState
import no.pradhan.agentview.nativeapp.app.MUTED_ALL_KEY
import no.pradhan.agentview.nativeapp.app.NoticeKind
import no.pradhan.agentview.nativeapp.app.Notifier
import no.pradhan.agentview.nativeapp.app.hub.knownMacs
import no.pradhan.agentview.nativeapp.app.minuteOfDay
import no.pradhan.agentview.nativeapp.app.quietWindow
import no.pradhan.agentview.nativeapp.app.silentNotice

// Whether a push shows at all, by the rules of chatNotice and runNotice. Those about chats and runs stay away while
// the app is on screen.
fun pushShows(p: PushPayload, on: Set<NoticeKind>, muted: Set<String>, foreground: Boolean): Boolean {
    val kind = kindOf(p)
    val turnEnd = kind == NoticeKind.Finished && p.run.isEmpty()
    val silenced = p.sessionId in muted && (turnEnd || (p.run.isNotEmpty() && kind != NoticeKind.Approval))
    return kind in on && (p.chat == null || !(foreground || silenced || (p.inRun && turnEnd)))
}

// Posts a decrypted push as a notification. It reads only what is on the phone, so it needs no network.
fun receivePush(app: Application, content: ByteArray, minute: Int = minuteOfDay()) {
    val push = parsePush(content) ?: return
    val notifier = Notifier(app)
    val prefs = app.getSharedPreferences("agentview", 0)
    val muted = prefs.getStringSet(MUTED_ALL_KEY, null) ?: prefs.getStringSet("muted", null)
    if (!pushShows(push, notifier.kindsOn(), muted.orEmpty(), AppState.foreground)) return
    val n = pushNotice(push, pushOf(app).state.value, knownMacs(prefs))
    val silent = silentNotice(n, minute, quietWindow(prefs.getString("quietHours", null)))
    if (noticeLogOf(app).first(Way.Push, n)) notifier.post(n, silent)
}
