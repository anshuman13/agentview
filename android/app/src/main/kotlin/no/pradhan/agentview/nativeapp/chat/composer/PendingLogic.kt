package no.pradhan.agentview.nativeapp.chat.composer

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.net.providerModes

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

// The reason that goes with a refusal: the comments on a plan, then what was typed.
fun refusal(comments: String, note: String): String =
    listOf(comments, note.trim()).filter(String::isNotEmpty).joinToString("\n\n")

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

private val PLAN_APPROVE = mapOf("acceptEdits" to "Approve and allow edits", "auto" to "Approve and use Auto")

// web planApproveModes: the plan card's Approve menu, approve and switch to each mode the provider has, not when the
// mode is unknown (the session list's cards).
fun planApproveModes(mode: String, provider: String?): List<Pair<String, String>> =
    if (mode.isEmpty()) {
        emptyList()
    } else {
        providerModes(provider).mapNotNull { m ->
            PLAN_APPROVE[m.value]?.let {
                m.value to it
            }
        }
    }
