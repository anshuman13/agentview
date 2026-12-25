package no.pradhan.agentview.nativeapp.chat.buildpage

import no.pradhan.agentview.nativeapp.chat.work.plainTitle
import no.pradhan.agentview.nativeapp.chat.composer.ownPage
import no.pradhan.agentview.nativeapp.net.BuildNeeds
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.Pending

// What a build waits for, and where it is answered.

// n is the task or step that asks, null for the check command. step: one of the final check, which takes no words: it
// runs again or is skipped. request: the id of a permission or question in the chat's pending ones.
data class Question(
    val n: Int?,
    val title: String,
    val needs: BuildNeeds,
    val line: String? = null,
    val step: Boolean = false,
    val request: String? = null
)

fun questions(b: EngineBuild): List<Question> = b.questions.map { q ->
    val task = b.tasks.firstOrNull { it.n == q.task }
    val title = task?.let { plainTitle(it.text) } ?: b.steps.firstOrNull { it.n == q.task }?.name
    Question(q.task, title ?: "The check command", q.needs, q.line, q.kind == "step", q.request)
}

// Several questions at once, one with several answers, and what is read before it is allowed need the chat's own card.
fun fitsCard(p: Pending) = when (p) {
    is Pending.Permission -> !p.readFirst && !ownPage(p)
    is Pending.Question -> p.questions.size == 1 && !p.questions[0].multiSelect
}

// A task that failed. It has the card of what was not built.
private fun failed(b: EngineBuild, q: Question) =
    q.request == null && q.needs.answers.isEmpty() && b.tasks.any { it.n == q.n && it.notBuilt != null }

// Those with a card on the page. A request is there until the chat has its answer.
fun carded(b: EngineBuild, pending: List<Pending>): List<Question> {
    val open = pending.filter(::fitsCard).map { it.id }.toSet()
    return questions(b).filter { (it.request == null || it.request in open) && !failed(b, it) }
}

// The check command is asked about on the build's own page.
fun asksOf(b: EngineBuild, part: BuildPart, all: List<Question>): List<Question> =
    if (onlyFeature(b) != null) {
        all
    } else {
        all.filter { q -> q.n in part.tasks || b.steps.any { it.n == q.n && it.feature == part.id } }
    }
