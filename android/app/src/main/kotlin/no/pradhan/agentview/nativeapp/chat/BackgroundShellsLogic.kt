package no.pradhan.agentview.nativeapp.chat

import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.net.BackgroundShell

// The composer's background list: running shells, then the finished ones, each with a muted duration ("Failed" in
// danger colour for a failed one, a muted "Stopped" for a stopped one) and opening to its command and output (web
// shared/chat/backgroundShells.ts).
data class ShellRow(val toolUseId: String, val label: String, val time: String, val failed: Boolean, val detail: String)

data class ShellRows(val running: List<ShellRow>, val finished: List<ShellRow>)

fun shellDuration(ms: Long): String {
    val s = maxOf(0L, Math.round(ms / MS_PER_SECOND))
    return when {
        s < SECONDS_PER_MINUTE -> "${s}s"
        s < SECONDS_PER_HOUR -> "${s / SECONDS_PER_MINUTE}m ${(s % SECONDS_PER_MINUTE).toString().padStart(2, '0')}s"
        else -> "${s / SECONDS_PER_HOUR}h ${((s % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE).toString().padStart(2, '0')}m"
    }
}

fun shellRows(shells: List<BackgroundShell>, now: Long): ShellRows {
    fun row(t: BackgroundShell) = ShellRow(
        t.toolUseId,
        t.label.ifEmpty { t.command ?: "" }.ifEmpty { "Shell command" },
        if (t.failed) "Failed" else if (t.stopped) "Stopped" else shellDuration((t.endedAt ?: now) - t.startedAt),
        t.failed,
        listOfNotNull(
            t.command?.takeIf { it.isNotEmpty() }?.let { "$ $it" },
            t.output?.takeIf { it.isNotEmpty() } ?: if (t.endedAt != null) "No output" else "No output yet",
            t.exitCode?.takeIf { t.failed }?.let { "[exited with code $it]" },
            "[killed]".takeIf { t.stopped }
        ).joinToString("\n"),
    )
    return ShellRows(shells.filter { it.endedAt == null }.map(::row), shells.filter { it.endedAt != null }.map(::row))
}

private const val MS_PER_SECOND = 1000.0
private const val SECONDS_PER_MINUTE = 60
private const val SECONDS_PER_HOUR = 3600
