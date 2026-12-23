package no.pradhan.agentview.nativeapp.app

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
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
import no.pradhan.agentview.nativeapp.ui.DiffLine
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

// About the characters in one row of an open notification; a longer line wraps, and wide letters take two places.
private const val ROW_WIDTH = 40
private val ONE_FILE_MARKS = setOf("New", "Deleted")

private const val WIDE_FROM = '\u2E80'
private const val OPEN_FOR_ALL = "Open to see all of it"

// A permission in the notification: `detail` is the open text, `listed` stands in the closed one when there is more to
// read than the chat's title. Allow shows only when `complete`: nothing is cut, missing or unreadable.
class AskPreview(val title: String, val detail: String, val complete: Boolean, val listed: String = "")

fun askPreview(p: Pending.Permission): AskPreview = editPreview(p) ?: when (p.toolName) {
    "Bash" -> mainInput(p, "Run a command", "command")
    "WebFetch" -> mainInput(p, "Open a web page", "url")
    "WebSearch" -> mainInput(p, "Search the web", "query")
    else -> {
        val known = p.toolName.isNotBlank() && p.input.keys.any { inputText(p.input, it).isNotBlank() }
        textPreview("Use a tool", listOf(p.toolName) + p.input.keys.map { inputLine(p.input, it) }, known)
    }
}

// What the agent says about its own request, and how long it may take: not part of what is allowed.
private val SAID_BESIDE = setOf("description", "prompt", "timeout")

private fun mainInput(p: Pending.Permission, title: String, key: String): AskPreview {
    val main = p.input.s(key).trim('\n')
    val others = p.input.keys - SAID_BESIDE - key
    return textPreview(title, listOf(main) + others.map { inputLine(p.input, it) }, main.isNotBlank())
}

private fun inputText(input: JsonObject, key: String): String {
    val v = input.getValue(key)
    return if (v is JsonPrimitive && v.isString) v.content else v.toString()
}

private fun inputLine(input: JsonObject, key: String) = "$key: ${inputText(input, key)}".trimEnd()

private fun textPreview(title: String, parts: List<String>, known: Boolean): AskPreview {
    val lines = parts.filter { it.isNotBlank() }.flatMap { it.lines() }
    val complete = known && fits(lines)
    val text = (if (complete) lines else cutLines(lines) + OPEN_FOR_ALL).joinToString("\n")
    return AskPreview(title, text, complete, listed = text)
}

// The lines that leave one row free, the last of them cut where the room ends.
private fun cutLines(lines: List<String>): List<String> {
    var room = PREVIEW_LINES - 1
    return lines.mapNotNull { line ->
        val left = room
        room -= rows(line)
        when {
            left <= 0 -> null
            room >= 0 -> line
            else -> {
                var used = 0
                line.takeWhile { c -> (used + width(c) < left * ROW_WIDTH).also { used += width(c) } } + "…"
            }
        }
    }
}

// An edit request: every file by name, then the changed lines that still fit. Null for any other tool.
fun editPreview(p: Pending.Permission): AskPreview? {
    if (editPairs(p.toolName, p.input) == null) return null
    val edits = editFiles(p.toolName, p.input)
    val changed = edits.flatMap { e -> lineDiff(e.old, e.new).filter { it.mark != ' ' } }
    val counts = "+${changed.count { it.mark == '+' }} -${changed.count { it.mark == '-' }}"
    val names = shortNames(edits)
    val one = oneName(edits) ?: p.input.s("file_path").substringAfterLast('/')
    val title = if (names.size > 1) "Change ${names.size} files $counts" else "${p.toolName} $one $counts"

    val listed = if (names.size > 1 || edits.any { it.to.isNotEmpty() }) names else emptyList()
    val all = listed + changed.map { it.mark + it.text }
    val lines = editLines(listed, changed)
    val named = listed.isNotEmpty() || fits(listOf(title), 1)
    val complete = named && readable(p, edits) && lines == all && fits(all)
    val detail = lines.joinToString("\n").ifEmpty { if (complete) "" else OPEN_FOR_ALL }
    return AskPreview(title, detail, complete, if (names.size > 1) names.joinToString() else "")
}

// The name in the title of a request for one file; where it moves stands in the text.
private fun oneName(edits: List<FileEdit>): String? = perFile(edits).firstOrNull()?.let {
    val mark = if (it.mark in ONE_FILE_MARKS) it.mark else ""
    it.copy(path = it.path.substringAfterLast('/'), mark = mark, to = "").title
}

// Several edits of one file as one, which says "every match" when one of them does.
private fun perFile(edits: List<FileEdit>) =
    edits.groupBy { Triple(it.path, it.mark, it.to) }.values.map { same -> same[0].copy(all = same.any { it.all }) }

private fun editLines(names: List<String>, changed: List<DiffLine>): List<String> {
    val room = PREVIEW_LINES - names.sumOf(::rows)
    if (room >= 0) return names + changed.take(room).map { it.mark + it.text.take(PREVIEW_WIDTH) }
    var used = 0
    val shown = names.takeWhile { name -> (used + rows(name) < PREVIEW_LINES).also { used += rows(name) } }
    return shown + "and ${plural(names.size - shown.size, "more file")}"
}

// Every edit names its file and says what happens to it.
private fun readable(p: Pending.Permission, edits: List<FileEdit>): Boolean {
    val asked = if (p.toolName == "MultiEdit") (p.input["edits"] as? JsonArray)?.size else 1
    return edits.isNotEmpty() && edits.size == asked &&
        edits.all { it.path.isNotBlank() && (it.mark.isNotEmpty() || it.old != it.new) }
}

private fun fits(lines: List<String>, room: Int = PREVIEW_LINES) =
    lines.sumOf(::rows) <= room && lines.none(::hides)

// Characters that can hide or reorder the text around them.
private val HIDING = setOf(
    Character.CONTROL,
    Character.FORMAT,
    Character.LINE_SEPARATOR,
    Character.PARAGRAPH_SEPARATOR
)

private fun hides(line: String) =
    line.codePoints().anyMatch { it != '\t'.code && Character.getType(it).toByte() in HIDING }

private fun width(c: Char) = if (c >= WIDE_FROM) 2 else 1

private fun rows(line: String) = maxOf(1, (line.sumOf(::width) + ROW_WIDTH - 1) / ROW_WIDTH)

// Each file once, without the folders they all share, so files with the same name can be told apart.
private fun shortNames(edits: List<FileEdit>): List<String> {
    val folders = edits.flatMap { listOf(it.path, it.to) }.filter { it.isNotEmpty() }.map { it.split('/').dropLast(1) }
    val shared = folders.reduceOrNull { a, b -> a.zip(b).takeWhile { (x, y) -> x == y }.map { it.first } }.orEmpty()
    fun short(path: String) = path.split('/').drop(shared.size).joinToString("/")
    return perFile(edits).map { it.copy(path = short(it.path), to = short(it.to)).title }
}

suspend fun noticeAsk(remote: NoticeRemote, n: Notice): Notice {
    val open = runCatching { remote.pending(n.chatId) }.getOrNull() ?: return n
    val permission = open.permission()
    val pick = open.pick()
    return when {
        permission != null -> {
            val preview = askPreview(permission)
            val listed = preview.listed.isNotEmpty()
            n.copy(
                ask = NoticeAsk.Permission,
                permissionId = permission.id,
                title = preview.title,
                body = if (listed) preview.listed else "${permission.toolName}: ${n.body}",
                sub = if (listed) n.body else n.sub,
                detail = preview.detail,
                allow = preview.complete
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
