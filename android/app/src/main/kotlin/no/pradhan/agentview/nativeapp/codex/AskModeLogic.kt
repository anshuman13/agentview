package no.pradhan.agentview.nativeapp.codex

private val ASK = Regex(
    "^(what|when|who|whom|why|how|which|where|did|does|is|are|was|were|can|could|should|will|would|summari[sz]e|" +
        "explain)\\b",
    RegexOption.IGNORE_CASE
)

// The desktop's is_question and shared/chat/outline.ts; shared/fixtures/question.json.
fun isQuestion(text: String) = text.trimEnd().endsWith("?") || ASK.containsMatchIn(text.trim())
