package no.pradhan.agentview.nativeapp.chat.composer

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.net.Ask
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.providerModes
import no.pradhan.agentview.nativeapp.ui.lineDiff

private const val QUOTE_MAX = 80

// What a request changes in one file. `mark` is "New", "Deleted" or "Moved to" with the place `to`, else empty.
data class FileEdit(
    val path: String,
    val mark: String,
    val to: String,
    val old: String,
    val new: String,
    // The text is replaced everywhere in the file.
    val all: Boolean
) {
    val title get() = listOf(path, "$mark $to".trim(), if (all) "every match" else "")
        .filter(String::isNotEmpty).joinToString(" · ")
}

// Desktop chat/composer/pending.rs changes: one per edit of an edit request. An edit without a path is of the
// request's.
fun editFiles(tool: String, input: JsonObject): List<FileEdit> {
    val edits = if (tool == "MultiEdit") (input["edits"] as? JsonArray).orEmpty() else listOf(input)
    return edits.filterIsInstance<JsonObject>().map {
        val to = it.s("move_path")
        val mark = when (it.s("kind")) {
            "add" -> "New"
            "delete" -> "Deleted"
            else -> if (to.isEmpty()) "" else "Moved to"
        }
        val path = it.s("file_path").ifEmpty { input.s("file_path") }
        val all = (it["replace_all"] as? JsonPrimitive)?.booleanOrNull == true
        FileEdit(path, mark, to, it.s("old_string"), it.s(if (tool == "Write") "content" else "new_string"), all)
    }
}

// The most of a change that stands whole on its card.
private const val CARD_ROWS = 8
private const val CARD_CHARS = 1200
private val EDITS = setOf("Edit", "Write", "MultiEdit")

// Every edit names its file and has its text.
fun changeReads(tool: String, input: JsonObject): Boolean {
    val edits = if (tool == "MultiEdit") (input["edits"] as? JsonArray).orEmpty() else listOf(input)
    val texts = if (tool == "Write") listOf("content") else listOf("old_string", "new_string")
    val whole = edits.all { e -> e is JsonObject && texts.all { (e[it] as? JsonPrimitive)?.isString == true } }
    return edits.isNotEmpty() && whole && editFiles(tool, input).all { it.path.isNotEmpty() }
}

// It is read whole on its own page before Allow: a long change, one that is read first anyway, and one that can't be
// read at all (shared/fixtures/read-page.json, desktop pending.rs paged).
fun ownPage(p: Pending.Permission): Boolean =
    p.toolName in EDITS && (p.readFirst || !changeReads(p.toolName, p.input) || longChange(p))

private fun longChange(p: Pending.Permission): Boolean {
    val files = editFiles(p.toolName, p.input)
    return files.sumOf { it.old.length + it.new.length } > CARD_CHARS ||
        files.sumOf { lineDiff(it.old, it.new).size } > CARD_ROWS
}

private const val PLAN_LINES = 12
private const val PLAN_CHARS = 800

// More than its card shows (desktop pending.rs long_plan).
fun longPlan(plan: String): Boolean =
    plan.trim().let { it.lines().size > PLAN_LINES || it.codePointCount(0, it.length) > PLAN_CHARS }

// The one line a card shows of a long plan: its first text, or its title when it has no other (desktop plan_line).
fun planLine(plan: String): String {
    val lines = plan.lines().map { it.trim() }.filter { it.isNotEmpty() }
    val line = lines.firstOrNull { !it.startsWith("#") } ?: lines.firstOrNull().orEmpty()
    return line.trimStart('#', '-', '*', '>', ' ').replace(Regex("^\\d+\\. "), "").replace(Regex("[*`]"), "")
}

// The plan's blocks split at blank lines, leaving fenced code whole.
fun planParagraphs(plan: String): List<String> {
    val out = mutableListOf<String>()
    var cur = mutableListOf<String>()
    var fence = false
    for (line in plan.lines()) {
        if (line.trimStart().let { it.startsWith("```") || it.startsWith("~~~") }) fence = !fence
        if (!fence && line.isBlank()) {
            if (cur.isNotEmpty()) out += cur.joinToString("\n")
            cur = mutableListOf()
        } else {
            cur += line
        }
    }
    if (cur.isNotEmpty()) out += cur.joinToString("\n")
    return out
}

fun planQuote(paragraph: String): String {
    val flat = paragraph.replace(Regex("\\s+"), " ").trim()
    return "> " + if (flat.length > QUOTE_MAX) flat.take(QUOTE_MAX).trimEnd() + "…" else flat
}

// web planFeedback: one message quoting each commented paragraph, then the comment; empty when there are none.
fun planFeedback(paragraphs: List<String>, notes: Map<Int, String>, on: String = "the plan"): String {
    val parts = paragraphs.mapIndexedNotNull { i, p ->
        notes[i]?.trim()?.takeIf {
            it.isNotEmpty()
        }?.let { "${planQuote(p)}\n$it" }
    }
    return if (parts.isEmpty()) "" else "Comments on $on:\n\n" + parts.joinToString("\n\n")
}

// shared/build/comments.ts unsentWait: why Build all waits, null when nothing is unsent.
fun unsentWait(n: Int, word: String = "comment"): String? {
    if (n == 0) return null
    return "Build all waits until your ${if (n == 1) "$word is" else "${word}s are"} sent or removed"
}

// The quiet line under a request: how many wait behind it.
internal fun moreAfter(more: Int) = when {
    more <= 0 -> null
    more == 1 -> "One more after this"
    else -> "$more more after this"
}

// Where you may pick several there is no Something else.
internal val Ask.hasOther get() = options.isNotEmpty() && !multiSelect

// What you picked and wrote on one question. Something else counts once it has words.
@Serializable
internal data class Reply(val picked: Set<String> = emptySet(), val other: Boolean = false, val typed: String = "") {
    fun pick(label: String, multi: Boolean) = when {
        !multi -> copy(picked = setOf(label), other = false)
        label in picked -> copy(picked = picked - label)
        else -> copy(picked = picked + label)
    }

    fun pickOther(multi: Boolean) = if (multi) copy(other = !other) else copy(picked = emptySet(), other = true)

    fun ready(ask: Ask) =
        if (other || ask.options.isEmpty()) typed.isNotBlank() else picked.isNotEmpty()

    // The picked labels in the order they stand in, then the typed words (desktop pending.rs).
    fun text(ask: Ask): String {
        val words = typed.trim().takeIf { other || ask.options.isEmpty() }
        return (ask.options.map { it.label }.filter { it in picked } + listOfNotNull(words)).joinToString(", ")
    }
}

// After Deny the box asks why, until a request comes up that was not open yet (desktop pending.rs asks_why).
// `known` has the ids of those that were, null when nothing was denied.
fun asksWhy(known: Set<String>?, open: List<String>) = known != null && known.containsAll(open)

// Desktop chat/composer/pending.rs decided_line: what you answered to a permission or a plan, beside its Undo.
fun decidedLine(tool: String, title: String, allow: Boolean, always: Boolean = false): String = when {
    tool == "ExitPlanMode" -> if (allow) "Plan approved" else "Plan sent back"
    always -> "Always allowed: $title"
    allow -> "Allowed: $title"
    else -> "Denied: $title"
}

fun answeredLine(answers: Collection<String>) = "Answered: ${answers.joinToString(", ")}"

// web blockedRule: the command of a blocked Bash rule, unescaped; any other rule as it is.
fun blockedRule(rule: String): String =
    if (rule.startsWith(
            "Bash("
        )
    ) {
        rule.removePrefix("Bash(").removeSuffix(")").replace(Regex("\\\\([\\\\()])"), "$1")
    } else {
        rule
    }

// "Allow and switch to Auto" (web canSwitchToAuto): not for plan approval, not when the mode is unknown (the session
// list's cards) or already auto, and only where the provider has auto.
fun canSwitchToAuto(tool: String, mode: String, provider: String?) =
    tool != "ExitPlanMode" && mode.isNotEmpty() && mode != "auto" && providerModes(provider).any { it.value == "auto" }
