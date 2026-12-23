package no.pradhan.agentview.nativeapp.app.menu

import no.pradhan.agentview.nativeapp.ops.McpRow
import no.pradhan.agentview.nativeapp.ops.PullRequest
import no.pradhan.agentview.nativeapp.ops.mcpShortName
import no.pradhan.agentview.nativeapp.workspace.GitFile

const val RESTART_WAITS = "Server restart waiting"

// The lines of Tools, null when nothing is up.

// A file with a staged and an unstaged part is in the list twice.
fun changedLine(files: List<GitFile>): String? = when (val n = files.distinctBy { it.path }.size) {
    0 -> null
    1 -> "1 changed file"
    else -> "$n changed files"
}

fun reviewLine(prs: List<PullRequest>): String? = when (val n = prs.count { it.reviewRequested }) {
    0 -> null
    1 -> "1 needs your review"
    else -> "$n need your review"
}

// The first server that needs you, "Linear needs sign in", and how many more do.
fun serverLine(servers: List<McpRow>): String? {
    val signIn = servers.filter { it.status == "needs-auth" }.map { "${mcpShortName(it.name)} needs sign in" }
    val lines = signIn + servers.filter { it.status == "failed" }.map { "${mcpShortName(it.name)} does not connect" }
    val first = lines.firstOrNull() ?: return null
    return if (lines.size > 1) "$first, ${lines.size - 1} more" else first
}
