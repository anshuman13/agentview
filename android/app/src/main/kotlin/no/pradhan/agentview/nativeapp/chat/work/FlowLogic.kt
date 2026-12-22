package no.pradhan.agentview.nativeapp.chat.work

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.chat.commitText
import no.pradhan.agentview.nativeapp.chat.parseBrief
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.SubChat
import no.pradhan.agentview.nativeapp.net.SubChatCommit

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
}

@Serializable
data class FlowLane(
    val title: String,
    val merged: Int,
    val alone: Boolean = false,
    val tasks: List<FlowTask> = emptyList()
) {
    val done get() = merged == tasks.size
    val needs get() = tasks.any { it.needs }
}

@Serializable
data class BuildFlow(
    val lanes: List<FlowLane> = emptyList(),
    val merged: Int = 0,
    val total: Int = 0,
    val agents: Int = 0,
    val testing: List<String> = emptyList(),
    val next: List<String> = emptyList()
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

sealed interface FlowRow {
    data class Head(val lane: FlowLane, val open: Boolean) : FlowRow

    // open: its lane shows all its tasks.
    data class Task(val task: FlowTask, val open: Boolean) : FlowRow

    // What a folded lane says when no task of it is being worked on.
    data class Idle(val lane: String, val text: String) : FlowRow
}

// The page's rows: a lane that needs you first, a folded lane with the tasks being worked on, an open one with all.
fun flowRows(flow: BuildFlow, open: Set<String>): List<FlowRow> =
    flow.lanes.sortedBy { !it.needs }.flatMap { lane ->
        val shown = lane.title in open
        val tasks = if (shown) lane.tasks else lane.tasks.filter { it.active }
        val idle = if (tasks.isEmpty()) idleText(lane, flow) else null
        listOf(FlowRow.Head(lane, shown)) + tasks.map { FlowRow.Task(it, shown) } +
            listOfNotNull(idle?.let { FlowRow.Idle(lane.title, it) })
    }

fun needsYou(rows: List<FlowRow>) = rows.any { it is FlowRow.Task && it.task.needs }

private fun idleText(lane: FlowLane, flow: BuildFlow): String? {
    val next = lane.tasks.firstOrNull { it.state == "waiting" }
    return when {
        next == null -> null
        lane.alone && flow.lanes.any { !it.alone && !it.done } -> "Starts when the other lanes are done"
        else -> "Next: ${next.text}"
    }
}

// The commits of a merged task one per line, or why it has none; null when the build did not note them.
fun proofText(t: FlowTask): String? {
    if (t.commits.isEmpty()) return t.noCommit?.let { "No commit: $it" }
    val more = t.commits.size - COMMITS_SHOWN
    val lines = t.commits.take(COMMITS_SHOWN).map(::commitText)
    return (lines + listOfNotNull("and $more more".takeIf { more > 0 })).joinToString("\n")
}

private const val COMMITS_SHOWN = 3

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
