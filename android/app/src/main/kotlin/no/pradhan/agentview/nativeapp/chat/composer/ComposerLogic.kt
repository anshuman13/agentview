package no.pradhan.agentview.nativeapp.chat.composer

import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.CommandInfo
import no.pradhan.agentview.nativeapp.net.ContextUsage
import no.pradhan.agentview.nativeapp.net.McpServer
import no.pradhan.agentview.nativeapp.net.ModelInfo
import no.pradhan.agentview.nativeapp.net.PlanUsage
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.ops.mcpSlug
import no.pradhan.agentview.nativeapp.ops.tokens

const val MAX_ROWS = 8
const val MAX_SAVED_PROMPTS = 50

fun rememberPrompt(text: String, stored: List<String>, max: Int = MAX_SAVED_PROMPTS) =
    if (text.isBlank()) stored else (stored.filter { it != text } + text).takeLast(max)
const val COMPACT_AT = 200_000
private const val COMPACT_SHARE = 0.8
private const val USAGE_HIGH_PCT = 80

val EFFORT_LEVELS = listOf("low", "medium", "high", "xhigh", "max")

// The labels are replaced by the ones in the server's settings file (Hub.refreshSettings).
val ACCOUNT_LABEL = mutableMapOf("main" to "Account 1", "alt" to "Account 2", "alt2" to "Account 3")
val ACCOUNT_NOTE = mapOf("alt2" to "Only picked by hand")

fun usageText(u: PlanUsage?) = listOfNotNull(
    u?.week?.let { "Week ${it.pct.toInt()}%" },
    u?.fiveHour?.let { "5-hour ${it.pct.toInt()}%" }
).joinToString(" · ")

fun reviewLabel(running: Boolean, hasChanges: Boolean) =
    when {
        running -> "Review changes · Agent is working"
        hasChanges -> "Review changes"
        else -> "Review changes · No changes"
    }

fun usageHigh(u: PlanUsage?) = maxOf(u?.week?.pct ?: 0.0, u?.fiveHour?.pct ?: 0.0) >= USAGE_HIGH_PCT

val EFFORT_LABEL = mapOf(
    "low" to "Low",
    "medium" to "Medium",
    "high" to "High",
    "xhigh" to "Extra high",
    "max" to "Max"
)

const val EFFORT_NOTE = "Higher effort means more thorough answers, but takes longer and uses your limits faster."

class Suggestion(val label: String, val detail: String, val insert: String)

data class Trigger(val start: Int, val query: String, val file: Boolean = false)

private val COMMAND_AT = Regex("(?:^|\\s)([/@])(\\S*)$")

fun commandTrigger(text: String, caret: Int): Trigger? {
    val before = text.substring(0, minOf(caret, text.length))
    val m = COMMAND_AT.find(before) ?: return null
    val query = m.groupValues[2]
    return Trigger(before.length - 1 - query.length, query, m.groupValues[1] == "@")
}

// Higher is better; null when the query is not in the name. A match at the start beats one inside, which beats
// scattered letters.
fun matchScore(name: String, query: String): Double? {
    val needle = query.lowercase().filter { !it.isWhitespace() }
    if (needle.isEmpty()) return 0.0
    val lower = name.lowercase()
    val len = name.length / 100.0
    val at = lower.indexOf(needle)
    if (at == 0) return 1100 - len
    if (at > 0) return 1000 - len
    var i = 0
    var gaps = 0
    var last = -1
    for (c in needle) {
        i = lower.indexOf(c, i)
        if (i < 0) return null
        if (last >= 0 && i != last + 1) gaps++
        last = i
        i++
    }
    return 600 - gaps - len
}

fun rankCommands(commands: List<CommandInfo>, query: String, limit: Int = MAX_ROWS): List<CommandInfo> =
    commands.mapNotNull { c ->
        matchScore(
            c.name,
            query
        )?.let { c to it }
    }.sortedByDescending { it.second }.take(limit).map { it.first }

fun rankFiles(files: List<String>, query: String, limit: Int = MAX_ROWS): List<String> =
    files.mapNotNull { f ->
        matchScore(
            f,
            query
        )?.let { f to it }
    }.sortedByDescending { it.second }.take(limit).map { it.first }

fun chatQuery(t: Trigger?): String? = t?.takeIf { it.file && it.query.startsWith("chat:") }?.query?.removePrefix(
    "chat:"
)

fun rankChats(chats: List<SavedSession>, query: String, limit: Int = MAX_ROWS): List<SavedSession> =
    chats.filter { it.title.isNotEmpty() }.mapNotNull { c ->
        matchScore(
            c.title,
            query
        )?.let { c to it }
    }.sortedByDescending { it.second }.take(limit).map { it.first }

fun acceptSuggestion(text: String, start: Int, caret: Int, insert: String): Pair<String, Int> =
    Pair("${text.substring(0, start)}$insert ${text.substring(caret)}", start + insert.length + 1)

// The field after a send that did not go through: the unsent text goes back in front of anything typed since.
fun restoreUnsent(current: String, sent: String) = if (current.isBlank()) sent else "$sent\n$current"

fun appendWord(text: String, add: String): String {
    val gap = if (text.isNotEmpty() && !text.last().isWhitespace()) " " else ""
    return "$text$gap$add"
}

// 80% of the model's window, or COMPACT_AT when the agent does not report it (shared/protocol.ts compactAt).
fun compactAt(
    contextWindow: Long?
): Long = contextWindow?.takeIf { it > 0 }?.let { Math.round(it * COMPACT_SHARE) } ?: COMPACT_AT.toLong()

data class ContextRow(
    val name: String,
    val tokens: String,
    val share: String,
    val part: Double,
    val kind: String,
    val tone: Int?,
    val gap: Boolean
)
data class ContextPanel(val used: String, val amount: String, val fill: Double, val rows: List<ContextRow>)

// web composerLogic contextPanel: the meter's percent (share of the auto-compact point), then the total against the
// window, then the agent's rows; part is the row's share of the bar, tone numbers the rows in the window, gap opens the
// reserve and free rows.
fun contextPanel(usage: ContextUsage?, context: Long?, contextWindow: Long?): ContextPanel? {
    val total = usage?.total ?: context ?: return null
    val max = usage?.max?.takeIf {
        it > 0
    } ?: contextWindow?.takeIf { it > 0 } ?: return ContextPanel("", "${tokens(total)} tokens", 0.0, emptyList())
    var tone = 0
    val list = usage?.rows.orEmpty()
    val rows = list.mapIndexed { i, r ->
        ContextRow(
            r.name,
            tokens(r.tokens),
            String.format(java.util.Locale.US, "%.1f%%", r.tokens * 100.0 / max),
            Math.round(r.tokens * 10000.0 / max) / 10000.0,
            r.kind,
            if (r.kind == "used") tone++ else null,
            r.kind != "used" && (i == 0 || list[i - 1].kind == "used")
        )
    }
    return ContextPanel(
        "${contextPercent(context ?: total, contextWindow?.takeIf { it > 0 } ?: max)}% context",
        "${tokens(total)} / ${tokens(max)}",
        minOf(1.0, total.toDouble() / max),
        rows
    )
}

fun contextPercent(context: Long?, contextWindow: Long?): Int? = context?.let {
    minOf(
        100,
        Math.round(it.toDouble() / compactAt(contextWindow) * 100).toInt()
    )
}

internal const val CONTEXT_HIGH = 80

// A chat at rest says so and offers to shorten it; the desktop's `full.rs` runs the same cases (`almost-full.json`).
internal fun almostFull(s: SessionInfo): Boolean {
    val rests = !s.running && !s.compacting && !s.readOnly
    return rests && (contextPercent(s.context, s.contextWindow) ?: 0) >= CONTEXT_HIGH
}

fun shortModel(name: String): String {
    val plain = name.replace(Regex("\\s*\\(.*\\)$"), "")
    return Regex(
        "^claude-([a-z]+)-(\\d+)-(\\d+).*$"
    ).replace(
        plain
    ) { m -> "${m.groupValues[1].replaceFirstChar { it.uppercase() }} ${m.groupValues[2]}.${m.groupValues[3]}" }
}

// The list row of the chat's model, which reports a full id ("claude-opus-5-5")
// where the list has its alias ("opus", "Opus 5.5").
fun modelRow(shown: List<ModelInfo>, model: String?): String? {
    if (model.isNullOrEmpty()) return null
    val name = shortModel(model)
    return (shown.firstOrNull { it.value == model } ?: shown.firstOrNull { shortModel(it.displayName) == name })?.value
}

val IMAGE_MARK = Regex("\\[Image: ([^\\]]+)]")
private val FILE_MARK = Regex("\\[(Image|File): ([^\\]]+)]")

// A user message split into text and the files it names.
sealed interface Part {
    data class Text(val text: String) : Part
    data class Image(val path: String) : Part
    data class File(val path: String) : Part
}

fun userParts(text: String): List<Part> {
    val out = mutableListOf<Part>()
    var at = 0
    for (m in FILE_MARK.findAll(text)) {
        if (m.range.first > at) out += Part.Text(text.substring(at, m.range.first).trim())
        val path = m.groupValues[2].trim()
        out += if (m.groupValues[1] == "Image") Part.Image(path) else Part.File(path)
        at = m.range.last + 1
    }
    if (at < text.length) out += Part.Text(text.substring(at).trim())
    return out.filter { it !is Part.Text || it.text.isNotEmpty() }
}

private const val MARK = "\\[(?:Image|File): [^\\]]+]"
private val ANY_MARK = Regex(" ?$MARK ?")
private val TRAILING_MARKS = Regex(" ?(?:$MARK ?)+$")

// A sent message: its words, and the files after them as one line, "8 photos". One file alone stays in the words and
// shows itself. The Mac has the same (`composer/file_rules.rs`, `sent-files.json`).
internal class SentFiles(val words: String, val line: String?, val files: List<Part>)

internal fun sentFiles(text: String): SentFiles {
    val last = TRAILING_MARKS.find(text)
    val files = last?.let { userParts(it.value) }.orEmpty()
    if (last == null || files.size < 2) return SentFiles(text, null, emptyList())
    val kind = if (files.all { it is Part.Image }) "photos" else "files"
    return SentFiles(text.substring(0, last.range.first).trimEnd(), "${files.size} $kind", files)
}

// An attachment is the "[Image: path]" or "[File: path]" marker in the prompt text. The composer edits the body and
// shows the markers as chips (web splitMarks).
class Marks(val body: String, val marks: List<String>)

fun splitMarks(text: String) = Marks(
    text.replace(TRAILING_MARKS, "").replace(ANY_MARK, " "),
    Regex(MARK).findAll(text).map { it.value }.toList(),
)

fun joinMarks(body: String, marks: List<String>): String {
    val gap = if (body.isNotEmpty() && marks.isNotEmpty()) " " else ""
    return "$body$gap${marks.joinToString("") { "$it " }}"
}

// The marker an upload adds to a prompt, by its mime type.
fun attachMark(mime: String, path: String) = "[${if (mime.startsWith("image/")) "Image" else "File"}: $path]"

fun markLabel(mark: String): String {
    val kind = mark.substring(1, mark.indexOf(':'))
    val path = mark.substring(mark.indexOf(' ') + 1, mark.length - 1)
    return "$kind ${path.substringAfterLast('/').ifEmpty { path }}"
}

fun toolId(server: String, tool: String) = "mcp__${mcpSlug(server)}__$tool"

// Add to chat on the MCP page: a line asking the agent to use the server or one of its tools.
fun useText(server: String, tool: String? = null) = "Use ${if (tool != null) {
    "the ${toolId(
        server,
        tool
    )} tool"
} else {
    "the $server MCP server"
}} for this."

// This chat's sent prompts newest first, then the saved ones newest first, without repeats (web buildHistory).
fun buildHistory(events: List<ChatEvent>, stored: List<String>) =
    (
        events.filter {
            it.kind == "user"
        }.map { it.text.trim() }.reversed() + stored.reversed()
        ).filter { it.isNotEmpty() }.distinct()

// The rest of the first earlier prompt that starts with the typed text, or "" (web ghostFor).
fun ghostFor(text: String, history: List<String>): String {
    if (text.length < 3) return ""
    return history.firstNotNullOfOrNull { h ->
        splitMarks(h).body.takeIf {
            it.length > text.length && it.startsWith(text)
        }
    }?.substring(text.length) ?: ""
}

// The empty field's hint; state is denied, waiting, compacting, running, stopped, starts or idle.
fun composerPlaceholder(state: String) = when (state) {
    "denied" -> "Why, or what to do instead"
    "waiting" -> "Answer above"
    "compacting" -> "Sends when compacting is done"
    "running" -> "Read at the next step"
    "stopped" -> "Say how it should go on"
    "starts" -> "Say what it should do now"
    else -> "Write a message"
}

// A prompt starting with "!" is a shell command for the chat's terminal, as on the web; null when it is a prompt or
// empty.
fun shellCommand(text: String): String? = text.trim().takeIf { it.startsWith("!") }?.drop(1)?.trim()?.ifEmpty { null }

// A draft lives under the chat's Claude session id, which outlives the live chat id, and
// under the live id until the chat has one.
fun draftKey(chat: String, sessionId: String?) = sessionId?.ifEmpty { null } ?: chat

// An open request over the box has its place, unless something is in it. Once you wrote, it stays while you type.
internal fun boxAway(waiting: Boolean, empty: Boolean, typing: Boolean, wrote: Boolean) =
    waiting && empty && !(typing && wrote)

// You stopped the last reply and have not written since. The desktop's `stopped_last` runs the same cases.
internal fun stoppedLast(events: List<ChatEvent>) =
    events.lastOrNull { it.kind == "user" || it.kind == "result" }?.let { it.kind == "result" && it.stopped } == true

// The chat goes on from another one and has no message of its own. The desktop's `starts_here` runs the same cases.
internal fun startsHere(events: List<ChatEvent>) =
    events.lastOrNull { it.starts || it.kind == "user" || it.kind == "assistant" }?.starts == true

internal fun placeholderState(waiting: Boolean, compacting: Boolean, running: Boolean, events: List<ChatEvent>) = when {
    waiting -> "waiting"
    compacting -> "compacting"
    running -> "running"
    stoppedLast(events) -> "stopped"
    startsHere(events) -> "starts"
    else -> "idle"
}

// The live chat's servers for the composer's Connectors sheet, sorted by name.
data class ConnectorRow(val name: String, val label: String, val tone: String, val note: String, val on: Boolean)

private val CONNECTOR_STATE = mapOf(
    "connected" to ("ok" to ""),
    "failed" to ("bad" to "Failed"),
    "needs-auth" to ("warn" to "Needs login"),
    "pending" to ("wait" to "Connecting"),
    "disabled" to ("off" to "Off")
)

fun composerConnectors(mcp: List<McpServer>): List<ConnectorRow> = mcp.map { s ->
    val (tone, note) = CONNECTOR_STATE[s.status] ?: ("off" to s.status)
    ConnectorRow(s.name, s.name.removePrefix("claude.ai "), tone, note, s.status != "disabled")
}.sortedBy { it.label.lowercase() }
