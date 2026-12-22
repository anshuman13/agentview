package no.pradhan.agentview.nativeapp.chat.outline

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.chat.transcript.editCount
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.chat.transcript.stripRound
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.sessions.matchesWords
import no.pradhan.agentview.nativeapp.sessions.queryWords

// shared/chat/outline.ts, checked by shared/fixtures/outline.json: one row per prompt with what came of it. The host
// builds it for the whole chat; the phone builds it from the loaded messages when the host cannot.
@Serializable
data class OutlineRow(
    val id: String,
    val at: Long = 0,
    val text: String = "",
    val outcome: String = "",
    // Claude's question still waits for an answer.
    val asked: Boolean = false,
    // The prompt asks something, or Claude asked something in its turn.
    val question: Boolean = false,
    val files: Int = 0
)

private const val PROMPT_MAX = 200
private const val OUTCOME_MAX = 100
private val MARK = Regex("\\[(Image|File): [^\\]]+]")
private val SPACES = Regex("\\s+")
private val LEAD = Regex("^[#>*\\-\\s]+")
private val ASK = Regex(
    "^(what|when|who|whom|why|how|which|where|did|does|is|are|was|were|can|could|should|will|would|summari[sz]e|" +
        "explain)\\b",
    RegexOption.IGNORE_CASE
)

private fun clip(s: String, max: Int) = if (s.length > max) "${s.take(max - 1).trimEnd()}…" else s

internal fun promptText(text: String): String {
    val words = text.replace(MARK, " ").replace(SPACES, " ").trim()
    return clip(words.ifEmpty { MARK.find(text)?.groupValues?.get(1) ?: "Message" }, PROMPT_MAX)
}

private fun isQuestion(text: String) = text.endsWith("?") || ASK.containsMatchIn(text)

private fun replyLine(text: String) =
    stripRound(text).trim().substringBefore('\n').replace(LEAD, "").replace("**", "").replace("`", "").trim()

private fun askedText(input: JsonObject) =
    ((input["questions"] as? JsonArray)?.firstOrNull() as? JsonObject)?.s("question")?.trim().orEmpty()

private class Turn(val prompt: ChatEvent) {
    private val done = LinkedHashSet<String>()
    private val paths = HashSet<String>()
    private var reply = ""
    private var ask = ""
    private var open = false

    fun say(text: String) {
        reply = replyLine(text).ifEmpty { reply }
    }

    fun use(e: ChatEvent, result: ChatEvent?) {
        val path = e.input.s("file_path")
        if (result?.isError != true && path.isNotEmpty() && editCount(e.name, e.input) != null) paths += path
        if (e.parent != null) return
        if (e.name.endsWith("__set_status")) {
            e.input.s("done").trim().removeSuffix(".").takeIf { it.isNotEmpty() }?.let { done += it }
        }
        if (e.name == "AskUserQuestion") {
            ask = askedText(e.input)
            open = result == null
        }
    }

    fun row(): OutlineRow {
        val asked = if (ask.isEmpty()) "" else "Claude asked: $ask"
        val waits = open && asked.isNotEmpty()
        val text = promptText(prompt.text)
        return OutlineRow(
            prompt.id,
            prompt.at,
            text,
            clip(if (waits) asked else done.joinToString(" · ").ifEmpty { reply.ifEmpty { asked } }, OUTCOME_MAX),
            waits,
            asked.isNotEmpty() || isQuestion(text),
            paths.size
        )
    }
}

fun outline(events: List<ChatEvent>): List<OutlineRow> {
    val results = events.filter { it.kind == "tool_result" }.associateBy { it.toolUseId }
    val turns = mutableListOf<Turn>()
    for (e in events) {
        when {
            e.kind == "user" -> turns += Turn(e)
            e.kind == "assistant" && e.parent == null -> turns.lastOrNull()?.say(e.text)
            e.kind == "tool_use" -> turns.lastOrNull()?.use(e, results[e.id])
        }
    }
    return turns.map { it.row() }
}

enum class OutlineFilter(val label: String, val has: (OutlineRow) -> Boolean) {
    All("All", { true }),
    Questions("Questions", { it.question }),
    Files("Changed files", { it.files > 0 })
}

// The rows a filter and a search leave, newest first, so the chips and the latest prompt are on the first screen.
fun outlineRows(rows: List<OutlineRow>, filter: OutlineFilter, query: String): List<OutlineRow> {
    val words = queryWords(query)
    return rows.asReversed().filter {
        filter.has(it) && (words.isEmpty() || matchesWords(words, it.text, it.outcome))
    }
}
