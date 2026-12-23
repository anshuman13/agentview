package no.pradhan.agentview.nativeapp.codex.autopilot

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.jobs.money
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveNow
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.net.Round
import no.pradhan.agentview.nativeapp.net.billing
import no.pradhan.agentview.nativeapp.net.dollars
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.sessions.state
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.workspace.PrFile

// Builds and jobs.

private val KIND = mapOf("job" to "Job", "build" to "Build")

fun activeRun(runs: List<ChatRun>, chatId: String?) = runs.lastOrNull { it.chatId == chatId && it.state != "done" }

// What a waiting run asked in its last round: the row's meta line carries it after the age.
fun askLine(
    run: LiveRun?
): String? = run?.line?.takeIf { run.needsYou && (run.outcome == "question" || run.outcome == "blocked") }

fun runLine(run: ChatRun): String = when {
    run.state == "paused" -> if (run.why.isNotEmpty()) "Paused · ${run.why}" else "Paused"
    run.kind == "build" -> buildLine(run)
    else -> "Job · ${run.branch}"
}

// "Build · 3 of 7 done · until 06:00", or what it waits for.
fun buildLine(run: ChatRun): String {
    if (run.why.isNotEmpty()) return "Build · ${run.why}"
    val step = when (run.phase) {
        "spec" -> "writing the spec"
        "recap" -> "writing the recap"
        "more" -> "finding more work"
        "design" -> "drawing the design"
        "compare" -> "comparing the built screens"
        else -> "${run.progress ?: "0 of 0"} done"
    }
    return "Build · $step" + (run.until?.let { " · until ${clock(it)}" } ?: "")
}

// The build chat's header line: "Task 4 of 7 · <task> · until 06:00" with the whole task line, or the step it is on.
// While it waits to try again only "Retrying at 02:14, connection failed". Null for other runs.
fun buildHead(run: ChatRun): String? = when {
    run.kind != "build" -> null
    run.state == "paused" && (endsByItself(run.why) || asksDesign(run)) -> run.why
    else -> stepHead(run)
}

private val PHASE_HEAD = mapOf(
    "design" to "Drawing the design",
    "spec" to "Writing the spec",
    "recap" to "Writing the recap",
    "more" to "Finding more work",
    "check" to "Final check and review",
    "compare" to "Comparing the built screens"
)

private fun stepHead(run: ChatRun): String =
    (PHASE_HEAD[run.phase.orEmpty()] ?: taskHead(run)) + (run.until?.let { " · until ${clock(it)}" } ?: "")

private fun taskHead(run: ChatRun): String {
    val parts = run.progress.orEmpty().split(" of ").map { it.toIntOrNull() ?: 0 }
    val done = parts[0]
    val total = parts.getOrElse(1) { 0 }
    return when {
        total == 0 -> "Starting"
        done >= total -> "All $total tasks done"
        else -> listOfNotNull("Task ${done + 1} of $total", run.task?.ifEmpty { null }).joinToString(" · ")
    }
}

// shared/build/build.ts endsByItself: a wait for a retry or for the usage limit, with its time in words.
private fun endsByItself(why: String) = why.startsWith("Retrying") || why.startsWith("Waiting for the 5-hour reset")

// shared/build/build.ts APPROVE: a build run waiting for Build all.
const val BUILD_APPROVE = "Approve the spec: Build all"

// shared/build/design.ts: what a build with a design waits for. Only the design's page can answer these; Resume cannot.
const val CHOOSE_PATH = "Choose how to start: design first"
const val LOOK_AT_DESIGN = "Look at the design"
const val LOOK_AT_BUILT = "Look at the built screens"
const val SHOW_DESIGN = "Show design"
private val DESIGN_ASKS = setOf(CHOOSE_PATH, LOOK_AT_DESIGN, LOOK_AT_BUILT)

fun asksDesign(run: ChatRun) = run.state == "paused" && run.why in DESIGN_ASKS

// The design's page has something to show: a choice, versions or the built screens.
fun hasDesign(run: ChatRun): Boolean {
    val design = run.design ?: return false
    return design.path == "design" || run.phase == "compare" || asksDesign(run)
}

fun firstRoundText(at: Long?) = "First round" + (at?.let { " ${clock(it)}" } ?: "")

fun nextRoundText(at: Long?) = "Next round" + (at?.let { " ${clock(it)}" } ?: "")

// A run's cost as the run card shows it: its summed tokens priced, or the provider's billing word.
fun runCost(run: ChatRun) = money(dollars(run.tokens), billing(run.provider))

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

enum class RunBadge { Next, Paused, Needs }

fun runBadge(run: LiveRun): RunBadge? = when {
    run.state == "done" -> null
    run.needsYou -> RunBadge.Needs
    run.state == "paused" -> RunBadge.Paused
    else -> RunBadge.Next
}

// The diff of a job run for review (web sessionApi RunDiff), from /api/runs/diff.
@Serializable
data class RunDiff(val branch: String = "", val files: List<PrFile> = emptyList(), val diff: String = "")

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
