package no.pradhan.agentview.nativeapp.codex

private val ASK = Regex(
    "^(what|when|who|whom|why|how|which|where|did|does|is|are|was|were|can|could|should|will|would|summari[sz]e|" +
        "explain)\\b",
    RegexOption.IGNORE_CASE
)

// The desktop's is_question and shared/chat/outline.ts; shared/fixtures/question.json.
fun isQuestion(text: String) = text.trimEnd().endsWith("?") || ASK.containsMatchIn(text.trim())

enum class AskMode(val label: String) {
    Task("Task"),
    Ask("Ask the agent");

    val other get() = if (this == Ask) Task else Ask
}

// What Send does with the ask box's text; a tap on the chip wins over the rule.
fun askMode(text: String, picked: AskMode?) = picked ?: if (isQuestion(text)) AskMode.Ask else AskMode.Task
