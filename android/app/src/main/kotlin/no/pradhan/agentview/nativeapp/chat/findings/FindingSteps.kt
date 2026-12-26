package no.pradhan.agentview.nativeapp.chat.findings

import no.pradhan.agentview.nativeapp.net.Finding
import no.pradhan.agentview.nativeapp.net.ReviewFindings
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.workspace.findingKey

// What a review found as a list you step through, the most serious first as the server orders it. The Mac has the same
// rules in chat/findings/rules.rs (`shared/fixtures/findings.json`).
const val NOT_LOADED = "The findings could not be loaded."

fun weightWord(f: Finding) = if (f.weight == "serious") "Serious" else "Small"

// The one to answer after `at`, else the first of the others.
fun nextFinding(open: List<Finding>, at: String): Finding? {
    val i = open.indexOfFirst { findingKey(it) == at }
    if (i < 0) return open.firstOrNull()
    return open.getOrNull(i + 1) ?: open.firstOrNull()?.takeIf { i > 0 }
}

// Over the box, null when none wait.
fun findingsLine(review: ReviewFindings): String? {
    val n = review.findings.size
    return when {
        n == 0 -> null
        review.done == 0 -> "The review found ${plural(n, "thing")}"
        else -> "${plural(n, "finding")} ${if (n == 1) "is" else "are"} left"
    }
}

fun noFindings(done: Int) = if (done > 0) "No findings are left" else "The review found nothing"

fun findFindings(open: List<Finding>, query: String): List<Finding> {
    val words = query.lowercase().split(' ').filter { it.isNotEmpty() }
    return open.filter { f ->
        val text = "${f.summary} ${f.file} ${f.failure.orEmpty()}".lowercase()
        words.all { it in text }
    }
}
