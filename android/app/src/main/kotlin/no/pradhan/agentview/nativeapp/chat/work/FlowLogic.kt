package no.pradhan.agentview.nativeapp.chat.work

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.chat.commitText
import no.pradhan.agentview.nativeapp.chat.parseBrief
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.SubChat
import no.pradhan.agentview.nativeapp.net.SubChatCommit
import no.pradhan.agentview.nativeapp.ui.plural

// shared/build/flow.ts: a build's tasks in lanes, as the server makes them from the spec, the run and the live agents.
@Serializable
data class FlowTask(
    val n: Int,
    val text: String,
    // merged, working, started (nobody on it now), built (waits for its test), blocked or waiting.
    val state: String,
    val agent: String? = null,
    val agentId: String? = null,
    val step: String? = null,
    val loop: String? = null,
    val why: String? = null,
    val needs: Boolean = false,
    // What a merged task has to show: its commits, or why there are none.
    val commits: List<SubChatCommit> = emptyList(),
    val noCommit: String? = null
) {
    val merged get() = state == "merged"
    val active get() = needs || state in setOf("working", "started", "built")
    val next get() = !merged && !active && state != "blocked"
    val aside get() = state == "blocked" && !needs
}

@Serializable
data class FlowLane(
    val title: String,
    val merged: Int,
    val alone: Boolean = false,
    val tasks: List<FlowTask> = emptyList()
) {
    val done get() = merged == tasks.size
}

@Serializable
data class BuildFlow(
    val lanes: List<FlowLane> = emptyList(),
    val merged: Int = 0,
    val total: Int = 0
) {
    val tasks get() = lanes.flatMap { it.tasks }
}

val FLOW_STEPS = listOf("Build", "Test", "Evaluate", "Merge")

enum class StepMark { Done, Now, Ahead }

// The marks of the four steps, none when nobody reported a step. A built task is past Build and on no step.
fun stepMarks(t: FlowTask): List<StepMark> {
    val built = t.state == "built"
    val at = if (built) 1 else FLOW_STEPS.indexOfFirst { it.equals(t.step, ignoreCase = true) }
    if (at < 0) return emptyList()
    return FLOW_STEPS.indices.map {
        when {
            it < at -> StepMark.Done
            it == at && !built -> StepMark.Now
            else -> StepMark.Ahead
        }
    }
}

// The page's parts, in their order.
enum class FlowPart(val label: String) {
    Needs("Needs you"),
    Working("Working"),

    // Work that stopped or waits, with nobody on any task.
    Started("Started"),
    Next("Next"),
    Aside("Set aside"),
    Done("Done")
}

sealed interface FlowRow {
    // open is null for a part that does not fold.
    data class Head(val part: FlowPart, val count: Int, val open: Boolean?) : FlowRow

    // name is its heading in the spec, title what the row says.
    data class Lane(val name: String, val title: String) : FlowRow
    data class Task(val task: FlowTask) : FlowRow
}

// The page's rows: every active task on top, whatever its lane, then what comes next by lane, and what is done, the
// newest first. Next and Done are folded until you open them, unless nothing stands above them. Working counts the
// tasks a live agent is on.
fun flowRows(flow: BuildFlow, folds: Map<FlowPart, Boolean>): List<FlowRow> {
    val (needs, active) = flow.tasks.filter { it.active }.partition { it.needs }
    val live = active.count { it.state == "working" }
    val done = flow.tasks.filter { it.merged }.sortedByDescending { it.n }
    val parts = listOf(
        Part(FlowPart.Needs, needs),
        if (live > 0) Part(FlowPart.Working, sorted(active), live) else Part(FlowPart.Started, sorted(active)),
        Part(FlowPart.Next, flow.tasks.filter { it.next }, folds = true),
        Part(FlowPart.Aside, flow.tasks.filter { it.aside }),
        Part(FlowPart.Done, done, folds = true)
    ).filter { it.tasks.isNotEmpty() }
    return parts.flatMapIndexed { i, p ->
        val open = if (p.folds) folds[p.part] ?: (i == 0) else null
        val rows = if (p.part == FlowPart.Next) nextRows(flow) else p.tasks.map(FlowRow::Task)
        listOf(FlowRow.Head(p.part, p.count, open)) + if (open == false) emptyList() else rows
    }
}

private class Part(
    val part: FlowPart,
    val tasks: List<FlowTask>,
    val count: Int = tasks.size,
    val folds: Boolean = false
)

private fun sorted(active: List<FlowTask>) = active.sortedWith(compareBy(::activeRank, FlowTask::n))

// The main agent, its helpers, then what nobody works on now.
private fun activeRank(t: FlowTask) = when {
    t.state != "working" -> 2
    t.agentId != null -> 1
    else -> 0
}

private fun nextRows(flow: BuildFlow): List<FlowRow> = flow.lanes.flatMap { lane ->
    val tasks = lane.tasks.filter { it.next }
    val later = lane.alone && flow.lanes.any { !it.alone && !it.done }
    val title = if (later) "After the others" else lane.title
    listOfNotNull(
        FlowRow.Lane(lane.title, title).takeIf { tasks.isNotEmpty() && title.isNotEmpty() }
    ) + tasks.map(FlowRow::Task)
}

// Why a task without an agent is blocked, or what it waits for. While the build runs, a started one is a helper's that
// ended.
fun restLine(t: FlowTask, running: Boolean): String? = when {
    t.why != null -> t.why
    t.state == "built" -> "Built, waits for its test"
    t.state != "started" -> null
    running -> "Helper done, waiting to merge"
    else -> "Started, no agent on it now"
}

// The steps of a task being worked on. A helper that ended is past the step its line still names.
fun showsSteps(t: FlowTask, running: Boolean) = t.active && !t.needs && !(running && t.state == "started")

// A paused or ended build in one row. A wait that ends by itself says until when.
data class BuildState(
    val title: String,
    val meta: String? = null,
    val action: String? = null,
    val waits: Boolean = false
)

fun buildState(run: ChatRun): BuildState? {
    val retry = RETRY.matchEntire(run.why)
    val reset = RESET.matchEntire(run.why)
    return when {
        run.state == "done" -> BuildState("Build ended", run.why.ifEmpty { null })
        run.state != "paused" -> null
        retry != null -> BuildState(
            "Tries again at ${retry.groupValues[1]}",
            retry.groupValues[2].replaceFirstChar { it.uppercase() },
            "Try now",
            waits = true
        )
        reset != null -> BuildState(
            "Paused \u00b7 continues at ${reset.groupValues[1]}",
            "Usage limit, goes on by itself",
            "Resume now",
            waits = true
        )
        else -> BuildState(run.why.ifEmpty { "Paused" }, action = "Resume")
    }
}

// shared/build/build.ts RETRYING and WAITING_RESET, with their times.
private val RETRY = Regex("""Retrying at (\d\d:\d\d), (.+)""")
private val RESET = Regex("""Waiting for the 5-hour reset at (\d\d:\d\d)""")

// What a merged task says before it is opened.
fun doneLine(t: FlowTask, result: TaskResult?): String? = when {
    t.commits.isNotEmpty() -> plural(t.commits.size, "commit")
    t.noCommit != null -> "No commit"
    !result?.commit.isNullOrEmpty() -> plural(1, "commit")
    else -> null
}

// A merged task opened: what came of it, then its commits.
fun doneText(t: FlowTask, result: TaskResult?): String? {
    val lines = listOfNotNull(result?.line, proofText(t) ?: result?.commit).filter { it.isNotEmpty() }
    return lines.takeIf { t.merged && it.isNotEmpty() }?.joinToString("\n")
}

// The commits of a merged task one per line, or why it has none; null when the build did not note them.
fun proofText(t: FlowTask): String? {
    if (t.commits.isEmpty()) return t.noCommit?.let { "No commit: $it" }
    return t.commits.joinToString("\n") { commitText(it) }
}

// What came of a merged task: its round's line and its commit.
data class TaskResult(val line: String = "", val commit: String = "")

// The result of each merged task, by its number.
fun taskResults(tasks: List<FlowTask>, subs: List<SubChat>): Map<Int, TaskResult> {
    // The brief counts without the tasks set aside.
    val counted = tasks.filter { it.state != "blocked" || it.needs }
    return counted.withIndex().filter { it.value.merged }.associate { (i, t) ->
        val own = subs.filter { it.isOf(i, counted) }
        t.n to TaskResult(
            own.lastOrNull { it.round != null }?.round?.line.orEmpty(),
            commitText(own.lastOrNull { it.commit != null }?.commit)
        )
    }
}

// A round names its task. An older round only has the number in its brief, which counts the ticked tasks, so it holds
// while the tasks were done in order.
private fun SubChat.isOf(i: Int, tasks: List<FlowTask>): Boolean {
    val named = round?.task
    if (named != null) return named == tasks[i].text
    val brief = parseBrief(title)
    return brief?.of == tasks.size && brief.n == i + 1 && tasks.take(i).all { it.merged }
}

// The chat's build run, also when it is done.
fun buildRun(runs: List<ChatRun>, chat: String): ChatRun? =
    runs.lastOrNull { it.chatId == chat && it.kind == "build" && !it.spec.isNullOrEmpty() }
