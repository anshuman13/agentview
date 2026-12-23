package no.pradhan.agentview.nativeapp.app

import no.pradhan.agentview.nativeapp.app.hub.answer
import no.pradhan.agentview.nativeapp.app.hub.permission
import no.pradhan.agentview.nativeapp.app.hub.send
import no.pradhan.agentview.nativeapp.chat.composer.FileEdit
import no.pradhan.agentview.nativeapp.chat.composer.editFiles
import no.pradhan.agentview.nativeapp.chat.transcript.editPairs
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.answerCmd
import no.pradhan.agentview.nativeapp.net.interruptCmd
import no.pradhan.agentview.nativeapp.net.permissionCmd
import no.pradhan.agentview.nativeapp.net.promptCmd
import no.pradhan.agentview.nativeapp.net.sendFailure
import no.pradhan.agentview.nativeapp.ui.lineDiff
import no.pradhan.agentview.nativeapp.ui.plural
import java.util.UUID

object NoticeOp {
    const val ALLOW = "no.pradhan.agentview.native.ALLOW"
    const val DENY = "no.pradhan.agentview.native.DENY"
    const val REPLY = "no.pradhan.agentview.native.REPLY"
    const val STOP = "no.pradhan.agentview.native.STOP"
    const val ANSWER = "no.pradhan.agentview.native.ANSWER"
}

// The server calls a notification action makes: read a chat's open requests and send it a command.
interface NoticeRemote {
    suspend fun pending(chat: String): List<Pending>
    suspend fun send(chat: String, body: String)
}

sealed interface ActionResult {
    data object Sent : ActionResult
    data object ReadOnly : ActionResult
    data class Failed(val text: String) : ActionResult
}

private fun List<Pending>.permission() = filterIsInstance<Pending.Permission>().firstOrNull {
    it.toolName != "ExitPlanMode"
}

private fun List<Pending>.pick() = filterIsInstance<Pending.Question>().firstOrNull()?.let { q ->
    q.questions.singleOrNull()?.takeIf {
        !it.multiSelect && it.options.isNotEmpty()
    }?.let { q.id to it }
}

private const val PREVIEW_LINES = 8
private const val PREVIEW_WIDTH = 100

// About the characters in one line of an open notification; a longer file name wraps.
private const val ROW_WIDTH = 40
private val ONE_FILE_MARKS = setOf("New", "Deleted")

// An edit request in the notification: every file by name, then the changed lines that still fit. `complete` is false
// when a file had to be left out.
class EditPreview(val title: String, val detail: String, val names: List<String>, val complete: Boolean)

fun editPreview(p: Pending.Permission): EditPreview? {
    if (editPairs(p.toolName, p.input) == null) return null
    val edits = editFiles(p.toolName, p.input)
    val changed = edits.flatMap { e -> lineDiff(e.old, e.new).filter { it.mark != ' ' } }
    val counts = "+${changed.count { it.mark == '+' }} -${changed.count { it.mark == '-' }}"
    val names = shortNames(edits)
    val file = edits.firstOrNull()
    val mark = file?.mark?.takeIf { it in ONE_FILE_MARKS }?.let { " · $it" }.orEmpty()
    val one = (file?.path ?: p.input.s("file_path")).substringAfterLast('/') + mark
    val title = if (names.size > 1) "Change ${names.size} files $counts" else "${p.toolName} $one $counts"

    val listed = if (names.size > 1 || edits.any { it.to.isNotEmpty() }) names else emptyList()
    val complete = listed.sumOf(::rows) <= PREVIEW_LINES
    val lines = if (complete) {
        val room = PREVIEW_LINES - listed.sumOf(::rows)
        listed + changed.take(room).map { it.mark + it.text.take(PREVIEW_WIDTH) }
    } else {
        var used = 0
        val shown = listed.takeWhile { name -> (used + rows(name) < PREVIEW_LINES).also { used += rows(name) } }
        shown + "and ${plural(listed.size - shown.size, "more file")}"
    }
    return EditPreview(title, lines.joinToString("\n"), names, complete)
}

private fun rows(name: String) = (name.length + ROW_WIDTH - 1) / ROW_WIDTH

// Each file once, without the folders they all share, so files with the same name can be told apart.
private fun shortNames(edits: List<FileEdit>): List<String> {
    val folders = edits.flatMap { listOf(it.path, it.to) }.filter { it.isNotEmpty() }.map { it.split('/').dropLast(1) }
    val shared = folders.reduceOrNull { a, b -> a.zip(b).takeWhile { (x, y) -> x == y }.map { it.first } }.orEmpty()
    fun short(path: String) = path.split('/').drop(shared.size).joinToString("/")
    return edits.distinctBy { it.title }.map { it.copy(path = short(it.path), to = short(it.to)).title }
}

// The permission the "Running chats" notification answers. It has no room for file names, so several files are
// allowed in the app.
fun runningAsk(n: Notice) = if (n.files > 1 || !n.allow) "" else n.permissionId

suspend fun noticeAsk(remote: NoticeRemote, n: Notice): Notice {
    val open = runCatching { remote.pending(n.chatId) }.getOrNull() ?: return n
    val permission = open.permission()
    val pick = open.pick()
    return when {
        permission != null -> {
            val preview = editPreview(permission)
            val several = preview != null && preview.names.size > 1
            n.copy(
                ask = NoticeAsk.Permission,
                permissionId = permission.id,
                title = preview?.title ?: n.title,
                body = if (several) preview.names.joinToString() else "${permission.toolName}: ${n.body}",
                sub = if (several) n.body else n.sub,
                detail = preview?.detail.orEmpty(),
                files = preview?.names?.size ?: 1,
                allow = preview?.complete ?: true
            )
        }
        pick != null -> {
            val labels = pick.second.options.map { it.label }
            n.copy(
                ask = NoticeAsk.Question,
                questionId = pick.first,
                body = pick.second.question,
                detail = labels.withIndex().joinToString("\n") { (i, l) -> "${i + 1}. $l" },
                options = labels
            )
        }
        open.any { it is Pending.Question } -> n.copy(ask = NoticeAsk.Question)
        else -> n
    }
}

// The same commands the in-app buttons send: interrupt for Stop, permission for Allow and Deny, answer for a question,
// prompt for a finished chat.
suspend fun runNoticeAction(
    remote: NoticeRemote,
    readOnly: Boolean,
    op: String,
    chat: String,
    text: String = "",
    requestId: String = "",
    newId: () -> String = { UUID.randomUUID().toString() }
): ActionResult {
    if (readOnly) return ActionResult.ReadOnly
    return try {
        val open = if (op == NoticeOp.STOP) emptyList() else remote.pending(chat)
        val body = when (op) {
            NoticeOp.STOP -> interruptCmd()
            NoticeOp.ALLOW, NoticeOp.DENY -> open.permission()?.takeIf {
                it.id == requestId
            }?.let { permissionCmd(it.id, op == NoticeOp.ALLOW) } ?: return ActionResult.Failed("Already answered")
            NoticeOp.ANSWER -> {
                val (id, ask) = open.pick()?.takeIf { (qid, a) ->
                    qid == requestId && a.options.any {
                        it.label == text
                    }
                } ?: return ActionResult.Failed("Already answered")
                answerCmd(id, mapOf(ask.question to text))
            }
            NoticeOp.REPLY -> {
                val reply = text.trim()
                if (reply.isEmpty()) return ActionResult.Failed("Nothing to send")
                val q = open.filterIsInstance<Pending.Question>().firstOrNull()
                val labels = open.pick()?.second?.options?.map { it.label }.orEmpty()
                val answer = labels.getOrNull((reply.toIntOrNull() ?: 0) - 1) ?: labels.firstOrNull {
                    it.equals(reply, ignoreCase = true)
                } ?: reply
                when {
                    q != null && q.questions.size == 1 -> answerCmd(q.id, mapOf(q.questions[0].question to answer))
                    q != null -> return ActionResult.Failed("Open the chat to answer")
                    open.isNotEmpty() -> return ActionResult.Failed("Open the chat to answer")
                    else -> promptCmd(reply, false, newId())
                }
            }
            else -> return ActionResult.Failed("Unknown action")
        }
        remote.send(chat, body)
        ActionResult.Sent
    } catch (e: Exception) {
        ActionResult.Failed("Not sent: ${sendFailure(e).text}")
    }
}

// Process-wide flag, so a notification action respects the read-only launch check like the Hub does.
object AppState {
    @Volatile var readOnly = false
}
