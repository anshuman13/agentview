package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.app.Tab
import no.pradhan.agentview.nativeapp.chat.composer.IMAGE_MARK

private val ASK = Regex(
    "^(what|when|who|whom|why|how|which|where|did|does|is|are|was|were|can|could|should|will|would|summari[sz]e|" +
        "explain|compare|look up|search|list|show|tell)\\b",
    RegexOption.IGNORE_CASE
)

// The desktop's is_question; shared/fixtures/question.json.
fun isQuestion(text: String) = text.trimEnd().endsWith("?") || ASK.containsMatchIn(text.trim())

enum class AskMode(val label: String) {
    Task("Task"),
    Ask("Ask the agent");

    val other get() = if (this == Ask) Task else Ask
}

// What Send does with the ask box's text; a tap on the chip wins over the rule. A photo is something to look at.
fun askMode(text: String, picked: AskMode?) =
    picked ?: if (IMAGE_MARK.containsMatchIn(text) || isQuestion(text)) AskMode.Ask else AskMode.Task

// Where the text goes: a task and its card, a question in the thread, a new chat, which can look at a photo, or a job
// that waits for an answer, which can look at one too (thread/JobCard.kt).
enum class SendTo { Task, Thread, Chat, Answer }

fun sendTo(text: String, mode: AskMode) = when {
    mode == AskMode.Task -> SendTo.Task
    IMAGE_MARK.containsMatchIn(text) -> SendTo.Chat
    else -> SendTo.Thread
}

// The answer comes in the thread, so a question asked under another tab goes there; null stays.
fun tabAfter(to: SendTo, from: Tab): Tab? = Tab.Codex.takeIf { to == SendTo.Thread && from != it }

// One question runs at a time. Meanwhile Send is Stop, but a typed task can still be added.
fun showsStop(text: String, to: SendTo, running: Boolean) = running && (text.isBlank() || to == SendTo.Thread)
