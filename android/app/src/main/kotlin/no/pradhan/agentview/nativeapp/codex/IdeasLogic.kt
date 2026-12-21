package no.pradhan.agentview.nativeapp.codex

import no.pradhan.agentview.nativeapp.codex.tasks.Split

// shared/tasks/ideas.ts: Muse's Ideas for Codex, open tasks an agent could take on, by the verb they start with.
private val AGENT_VERBS = Regex(
    "^(draft|write|research|find|summari[sz]e|prepare|prep|review|check|look up|look into|compare|plan|read|reply|" +
        "answer|investigate|analy[sz]e|update|fix|outline|collect|gather|list)\\b",
    RegexOption.IGNORE_CASE
)

const val IDEAS_SHOWN = 3

fun canDelegate(title: String?) = AGENT_VERBS.containsMatchIn((title ?: "").trim())

fun pickIdeas(tasks: List<Row>, hidden: Set<String>): List<Row> =
    tasks.filter {
        it.status == "open" && canDelegate(shownTitle(it)) && it.key !in hidden
    }.sortedBy { it.at ?: Long.MAX_VALUE }.take(
        IDEAS_SHOWN
    )

fun ideasShown(s: Split) = s.overdue.isEmpty() && s.today.none { it.at != null }

fun ideaTitle(title: String) = "I can help: ${title.replaceFirstChar { it.lowercase() }}"
