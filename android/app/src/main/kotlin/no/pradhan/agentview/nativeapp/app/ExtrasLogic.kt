package no.pradhan.agentview.nativeapp.app

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.codex.autopilot.STOPPED_BY_YOU
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.sessions.waits
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import java.net.URLEncoder
import java.time.LocalTime

// Each kind is one Android channel and one switch in Settings, in the order they show there. Builds and routines use
// the same three. An id never changes: Android keeps the user's sound and on or off under it.
enum class NoticeKind(val channel: String, val label: String) {
    Approval("approvals", "Needs you"),
    Finished("finished", "Finished"),
    Failed("failed", "Failed"),
}

// The channels builds and routines had for themselves in older versions, each for an end and for a stop that needs you.
val RUN_CHANNELS = setOf("builds", "routines")

// The kinds that stay on when those channels go: a kind with any of its old channels on.
fun kindsOf(channelsOn: Set<String>): Set<NoticeKind> {
    val runs = channelsOn.any { it in RUN_CHANNELS }
    return NoticeKind.entries.filter { it.channel in channelsOn || (runs && it != NoticeKind.Failed) }.toSet()
}

enum class NoticeAsk { None, Permission, Question }

@Serializable
data class Notice(
    val kind: NoticeKind,
    val chatId: String,
    val title: String,
    val body: String,
    val ask: NoticeAsk = NoticeAsk.None,
    val permissionId: String = "",
    val questionId: String = "",
    val detail: String = "",
    val sub: String = "",
    val options: List<String> = emptyList(),
    // Whether the notification shows all of what a permission asks: without that it has no Allow.
    val allow: Boolean = false,
    // Of a build or a routine: it says it all, so nothing is looked up in the chat and there is no Reply.
    val run: Boolean = false,
    val runId: String = "",
    // The newest open request, also when it cannot be answered from the notification.
    val requestId: String = "",
    // When it happened or was sent, 0 for now.
    val at: Long = 0,
    // Where a tap goes, the chat when empty.
    val link: String = "",
    // The Mac it came from, by address and by name. The buttons talk only to that one.
    val origin: String = "",
    val mac: String = "",
    // The chat's title.
    val chat: String = "",
    // From Mordin and not about a chat, so opening the app does not clear it.
    val mordin: Boolean = false,
    val calls: List<NoticeCall> = emptyList(),
    // What a build asks; `options` are the labels of its answers.
    val build: BuildQuestion? = null
)

// A button Mordin gave a push: `opens` shows the address, else it is called.
@Serializable
data class NoticeCall(val label: String, val url: String, val opens: Boolean)

// Android cuts the end of a long line, where the Mac stands.
private const val ABOUT_MAX = 28

// Which chat on which Mac.
fun Notice.about(): String {
    val name = chat.ifEmpty { sub }
    val short = if (name.length > ABOUT_MAX) name.take(ABOUT_MAX - 1).trimEnd() + "…" else name
    return when {
        mac.isEmpty() -> sub
        name.isEmpty() -> mac
        else -> "$short, on $mac"
    }
}

// Two questions of one chat are two notifications, also from two tasks of its build.
fun noticeId(n: Notice): Int {
    val asks = n.requestId + n.build?.task?.toString().orEmpty()
    val about = if (n.chatId.isEmpty()) n.link + n.title else n.chatId + asks
    return (n.kind.channel + about).hashCode()
}

fun repoName(c: LiveChat) = c.cwd.trimEnd('/').substringAfterLast('/')

// Cases in shared/fixtures/chat-notices.json: the one notice a chat's live-list
// change earns.
// A muted chat (Slack's mute) skips Finished; Needs you and Failed still come. The chat of a run stays silent: the run
// reports.
// Nothing of a build with a stop time comes before then: the Mac pushes what is still open at that time.
fun chatNotice(before: LiveChat, c: LiveChat, muted: Boolean): Notice? {
    if (c.quietTurns) return null
    val repo = repoName(c)
    val asked = c.pending - before.pending - (c.quiet - before.quiet).coerceAtLeast(0)
    if (asked > 0) return Notice(NoticeKind.Approval, c.id, "Needs you in $repo", c.title)
    if (c.failed && !before.failed) return Notice(NoticeKind.Failed, c.id, "Failed in $repo", c.title)
    // The run can be gone from the list in the same change that ends the turn.
    val inRun = before.run != null || c.run != null
    val stopped = before.running && !c.running && !c.failed
    if (muted || inRun || !stopped) return null
    val title = "Finished in $repo"
    return if (c.last.isNullOrEmpty()) {
        Notice(
            NoticeKind.Finished,
            c.id,
            title,
            c.title
        )
    } else {
        Notice(NoticeKind.Finished, c.id, title, c.last, sub = c.title)
    }
}

fun notices(was: List<LiveChat>, now: List<LiveChat>, muted: Set<String> = emptySet()): List<Notice> =
    now.mapNotNull { c ->
        val before = was.firstOrNull { it.id == c.id } ?: return@mapNotNull null
        chatNotice(before, c, c.sessionId in muted)?.copy(at = c.lastActive)
    }

// The chats whose last open request was answered.
fun answeredChats(was: List<LiveChat>, now: List<LiveChat>): Set<String> {
    val open = now.filter { it.pending > 0 }.map { it.id }.toSet()
    return was.filter { it.pending > 0 }.map { it.id }.toSet() - open
}

private const val RUN_DONE = "done"

private fun runWord(r: ChatRun) = if (r.kind == "job") "Routine" else "Build"

private fun hasEnded(before: ChatRun, r: ChatRun) =
    before.state != RUN_DONE && r.state == RUN_DONE && r.why != STOPPED_BY_YOU

// The notice a build or a routine in a repo earns when it ends or stops for you. A run whose chat
// already waits or failed says nothing more: the chat has its own notice.
fun runNotice(before: ChatRun, r: ChatRun, chat: LiveChat?, muted: Boolean): Notice? {
    val ended = hasEnded(before, r) && !muted
    val told = chat != null && (chat.pending > 0 || chat.failed)
    val needs = r.needsYou && !before.needsYou && !told
    if (!ended && !needs) return null
    val title = "${runWord(r)} ${if (needs) "needs you" else "ended"}${inRepo(chat?.cwd ?: r.cwd)}"
    val kind = if (needs) NoticeKind.Approval else NoticeKind.Finished
    val n = Notice(kind, r.chatId, title, r.title, run = true, runId = r.id, at = r.endedAt ?: 0)
    return if (r.why.isEmpty()) n else n.copy(body = r.why, sub = r.title)
}

private fun inRepo(cwd: String?): String {
    val repo = cwd.orEmpty().trimEnd('/').substringAfterLast('/')
    return if (repo.isEmpty()) "" else " in $repo"
}

// Before its stop time a build says nothing: the Mac pushes how it stands then.
private fun isQuiet(r: ChatRun, at: Long) = r.kind == "build" && (r.until ?: 0) > at

fun runNotices(
    was: List<ChatRun>,
    now: List<ChatRun>,
    live: List<LiveChat>,
    muted: Set<String>,
    at: Long = System.currentTimeMillis()
): List<Notice> =
    now.filterNot { isQuiet(it, at) }.mapNotNull { r ->
        val before = was.firstOrNull { it.id == r.id } ?: return@mapNotNull null
        runNotice(before, r, live.firstOrNull { it.id == r.chatId }, r.sessionId in muted)
    }

// The quiet hours Settings offers; any other stored value is Off.
val QUIET_HOURS = listOf("22:00-07:00", "20:00-08:00")

fun quietWindow(pref: String?): Pair<Int, Int>? {
    if (pref !in QUIET_HOURS) return null
    val (start, end) = pref!!.split("-").map {
        it.substringBefore(":").toInt() * MINUTES_PER_HOUR + it.substringAfter(":").toInt()
    }
    return start to end
}

// In quiet hours what only reports an end is silent; what failed or waits for you keeps its sound.
fun silentNotice(n: Notice, minuteOfDay: Int, window: Pair<Int, Int>?): Boolean {
    if (window == null || n.kind != NoticeKind.Finished) return false
    val (start, end) = window
    return if (start <= end) minuteOfDay in start until end else minuteOfDay >= start || minuteOfDay < end
}

fun minuteOfDay() = LocalTime.now().let { it.hour * MINUTES_PER_HOUR + it.minute }

const val WAITING_MAX = 5

@Serializable
data class WaitingLine(val chatId: String, val title: String, val repo: String)

@Serializable
data class WaitingSnapshot(val total: Int = 0, val lines: List<WaitingLine> = emptyList())

fun waitingSnapshot(live: List<LiveChat>): WaitingSnapshot {
    val waiting = live.filter { it.waits }.sortedBy { it.lastActive }
    return WaitingSnapshot(
        waiting.size,
        waiting.take(WAITING_MAX).map { WaitingLine(it.id, it.title.ifBlank { UNTITLED }, repoName(it)) }
    )
}

fun WaitingLine.text() = if (repo.isEmpty()) title else "$title · $repo"

const val SESSIONS_LINK = "agentview://open?view=sessions"

private fun part(s: String) = URLEncoder.encode(s, "UTF-8")

fun chatLink(id: String) = "agentview://open?chat=${part(id)}"

// With what finds the chat on the Mac that sent the push, also when it is closed there.
fun pushedChatLink(id: String, session: String, mac: String) = chatLink(id) +
    (if (session.isEmpty()) "" else "&session=${part(session)}") + (if (mac.isEmpty()) "" else "&mac=${part(mac)}")

// `type` is task, meeting or routine.
fun rowLink(type: String, key: String) = "agentview://open?$type=${part(key)}"

fun viewLink(view: String) = "agentview://open?view=$view"

data class SharedItem(val text: String?, val subject: String?, val images: List<String>)

data class ShareTask(val title: String, val body: String, val url: String?)

private val URL_RE = Regex("https?://\\S+")
private const val TITLE_MAX = 120

fun shareTask(subject: String?, text: String?): ShareTask {
    val t = text?.trim().orEmpty()
    val url = URL_RE.find(t)?.value
    val lines = (if (url != null) t.replace(url, "") else t).lines().map { it.trim() }.filter { it.isNotEmpty() }
    val sub = subject?.trim()?.takeIf { it.isNotEmpty() }
    val title = (sub ?: lines.firstOrNull() ?: url ?: "Shared item").take(TITLE_MAX)
    return ShareTask(title, (if (sub != null) lines else lines.drop(1)).joinToString("\n"), url)
}

fun shareChatText(subject: String?, text: String?): String =
    listOfNotNull(
        subject?.trim()?.takeIf { it.isNotEmpty() && it != text?.trim() },
        text?.trim()?.takeIf { it.isNotEmpty() }
    ).joinToString("\n")

object Shortcut {
    const val NEW_CHAT = "new-chat"
    const val ADD_TASK = "add-task"
}

private const val MINUTES_PER_HOUR = 60
