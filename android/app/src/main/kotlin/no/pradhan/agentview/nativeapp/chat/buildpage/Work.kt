package no.pradhan.agentview.nativeapp.chat.buildpage

import no.pradhan.agentview.nativeapp.net.BuildNeeds
import no.pradhan.agentview.nativeapp.net.BuildTranscript
import no.pradhan.agentview.nativeapp.net.BuildTry
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.plural

// A task, or a step after the last one. notes: what its page says of it.
data class Work(
    val n: Int,
    val step: Boolean,
    val state: String,
    val needs: BuildNeeds? = null,
    val works: String? = null,
    val notes: List<String> = emptyList(),
    val commits: List<String> = emptyList(),
    val tries: List<BuildTry> = emptyList(),
    // The check is a command and has no agent.
    val hasAgent: Boolean = true
) {
    val live get() = tries.lastOrNull()?.let { it.end == null } == true
}

fun workOf(b: EngineBuild, n: Int): Work? =
    b.tasks.firstOrNull { it.n == n }?.let { t ->
        val open = t.after.filter { a -> b.tasks.any { it.n == a && it.state != "done" } }
        val after = open.takeIf { t.state == "waiting" && t.why == null && it.isNotEmpty() }
            ?.let { "Starts after ${if (it.size == 1) "task" else "tasks"} ${it.joinToString(", ")}" }
        val notes = listOfNotNull(t.why, after, t.summary)
        Work(n, false, t.state, t.needs, t.works, notes, t.commits, t.tries, t.tries.isNotEmpty())
    } ?: b.steps.firstOrNull { it.n == n }?.let { s ->
        val agent = s.kind != "check" && s.tries.isNotEmpty()
        Work(n, true, s.state, s.needs, notes = listOfNotNull(s.problem), tries = s.tries, hasAgent = agent)
    }

// The server takes words for a task until it is done, also as the answer to its question. A step takes none: its
// question has Run it again and Skip.
fun canWrite(b: EngineBuild, w: Work) = b.state != "stopped" && w.state != "done" && !w.step

// Not while its work is merged, and only when an agent has been at it.
fun canStartOver(b: EngineBuild, w: Work) =
    b.state != "stopped" && !w.step && w.tries.isNotEmpty() && w.state !in setOf("done", "merging", "checking")

// The lines of its Done when.
fun checksOf(done: String): List<String> =
    done.lines().map { it.trim().removePrefix("- ") }.filter { it.isNotEmpty() }

fun commitLine(commits: List<String>) =
    "${plural(commits.size, "commit")}: ${commits.joinToString(", ") { it.take(SHORT_HASH) }}"

private const val SHORT_HASH = 9

// The newest page put after what is loaded already. Null when events are missing between them.
fun joinPages(kept: BuildTranscript?, latest: BuildTranscript): BuildTranscript? {
    if (kept == null || kept.events.isEmpty() || latest.earlier == 0) return latest
    val first = latest.events.firstOrNull()?.id
    val at = kept.events.indexOfFirst { it.id == first }
    return if (at < 0) null else BuildTranscript(kept.events.take(at) + latest.events, kept.earlier, latest.session)
}

fun withEarlier(kept: BuildTranscript, older: BuildTranscript): BuildTranscript {
    val known = kept.events.mapTo(HashSet()) { it.id }
    return BuildTranscript(older.events.filter { it.id !in known } + kept.events, older.earlier, kept.session)
}
