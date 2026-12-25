package no.pradhan.agentview.nativeapp.codex.autopilot

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveNow
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.net.Round
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.workspace.PrFile

// Builds and jobs.

private val KIND = mapOf("job" to "Job", "build" to "Build")

fun activeRun(runs: List<ChatRun>, chatId: String?) = runs.lastOrNull { it.chatId == chatId && it.state != "done" }

fun runLine(run: ChatRun): String = when {
    run.state != "paused" -> "Job \u00b7 ${run.branch}"
    run.why.isNotEmpty() -> "Paused \u00b7 ${run.why}"
    else -> "Paused"
}

private val PHASE_STEP = mapOf(
    "design" to "Drawing the design",
    "spec" to "Writing the spec",
    "recap" to "Writing the recap",
    "more" to "Finding more work",
    "check" to "Final check and review",
    "compare" to "Comparing the built screens"
)

// What a running build does while it is on none of its tasks.
fun phaseStep(run: ChatRun): String? = PHASE_STEP[run.phase].takeIf { run.state == "running" }

// server/src/session/build/runs.ts STOPPED_BY_YOU.
const val STOPPED_BY_YOU = "you stopped it"

// shared/build/build.ts APPROVE: a build run waiting for Build all.
const val BUILD_APPROVE = "Approve the spec: Build all"

// shared/build/design.ts: what a build with a design waits for. Only the design's page can answer these; Resume cannot.
const val CHOOSE_PATH = "Choose how to start: design first"
const val LOOK_AT_DESIGN = "Look at the design"
const val LOOK_AT_BUILT = "Look at the built screens"
const val SHOW_DESIGN = "Show design"
private val DESIGN_ASKS = setOf(CHOOSE_PATH, LOOK_AT_DESIGN, LOOK_AT_BUILT)

fun asksDesign(run: ChatRun) = run.state == "paused" && run.why in DESIGN_ASKS

fun asksDesign(run: LiveRun) = run.state == "paused" && run.why in DESIGN_ASKS

fun waitsForYou(run: ChatRun) =
    run.needsYou || asksDesign(run) || (run.state == "paused" && run.why == BUILD_APPROVE)

// The design's page has something to show: a choice, versions or the built screens.
fun hasDesign(run: ChatRun): Boolean {
    val design = run.design ?: return false
    return design.path == "design" || run.phase == "compare" || asksDesign(run)
}

fun firstRoundText(at: Long?) = "First round" + (at?.let { " ${clock(it)}" } ?: "")

fun nextRoundText(at: Long?) = "Next round" + (at?.let { " ${clock(it)}" } ?: "")

private fun roundOutcome(r: Round) = when {
    r.outcome == "quiet" -> "nothing to do"
    r.line.isEmpty() -> r.outcome
    else -> "${r.outcome}: ${r.line}"
}

private fun roundSummary(r: Round) = "Round ${r.n} · ${clock(r.at)} · " + roundOutcome(r)

// The run card's first row (web composerLogic loopNow): the agent's status or the last round, whichever is newer.
data class LoopNow(
    val title: String,
    val at: Long?,
    val source: String,
    val next: String? = null,
    val stepsLeft: Int = 0
)

fun loopNow(run: ChatRun, now: LiveNow?): LoopNow {
    val last = run.rounds.lastOrNull()
    if (now != null && now.at >= run.startedAt && (last == null || now.at >= last.at)) {
        return LoopNow(now.text, now.at, "status", next = now.next?.firstOrNull(), stepsLeft = now.next?.size ?: 0)
    }
    if (last != null) return LoopNow(roundSummary(last), null, "round")
    return LoopNow(firstRoundText(run.nextAt), null, "none")
}

// The meta line of the run card's first row (web runLogic nowMeta): the status time, the next step and the steps left.
fun nowMeta(now: LoopNow): String = listOfNotNull(
    now.at?.let { clock(it) },
    now.next?.let { "Next: $it" },
    now.stepsLeft.takeIf { it > 0 }?.let { "${plural(it, "step")} left" },
).joinToString(" · ")

fun stoppedText(run: ChatRun) = "${KIND[run.kind] ?: "Run"} stopped"

fun outcomeDot(outcome: String) = when (outcome) {
    "blocked", "question" -> DotState.Warn
    "failed" -> DotState.Bad
    "done" -> DotState.Ok
    else -> DotState.Faint
}

// The diff of a job run for review, from /api/runs/diff. hidden: the files whose changes the server could not show.
@Serializable
data class RunDiff(
    val branch: String = "",
    val files: List<PrFile> = emptyList(),
    val diff: String = "",
    val hidden: List<String> = emptyList()
)

// The files that can't be shown stand first, so they are named before "Show more".
fun filesToRead(diff: RunDiff): List<PrFile> {
    val hidden = diff.hidden.toSet()
    return diff.files.sortedBy { it.path !in hidden }
}

// Why Approve is not offered; null when every change can be read.
fun unreadable(diff: RunDiff): String? = when (diff.hidden.size) {
    0 -> null
    1 -> "The phone can\u2019t show ${diff.hidden[0].substringAfterLast('/')}"
    else -> "The phone can\u2019t show ${diff.hidden.size} files"
}

fun parseRunDiff(body: String): RunDiff = protocolJson.decodeFromString(RunDiff.serializer(), body)

// A commit of a run's folder (web GitCommit), from /api/git/log.
@Serializable
data class GitCommit(val hash: String, val subject: String, val at: Long)

@Serializable
private data class GitLog(val commits: List<GitCommit> = emptyList())

fun parseGitLog(body: String): List<GitCommit> = protocolJson.decodeFromString(GitLog.serializer(), body).commits

// The review summary row's meta (web ReviewCard): "<branch> · +A -D · N files · <ago>".
fun reviewMeta(run: ChatRun, diff: RunDiff?, now: Long): String {
    val size = diff?.let { d ->
        listOf("+${d.files.sumOf { it.additions }} -${d.files.sumOf { it.deletions }}", plural(d.files.size, "file"))
    } ?: emptyList()
    val ago = agoShort(run.rounds.lastOrNull()?.at ?: run.startedAt, now, " ago")
    return (listOf(run.branch) + size + ago).joinToString(" · ")
}
