package no.pradhan.agentview.nativeapp.chat.work

import no.pradhan.agentview.nativeapp.chat.commitText
import no.pradhan.agentview.nativeapp.chat.parseBrief
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.SubChat
import no.pradhan.agentview.nativeapp.workspace.SpecTask

enum class TaskState { Done, Doing, Waiting }

// A task of a build's spec with what came of it and the commit it made.
data class BuildTask(val text: String, val state: TaskState, val result: String = "", val commit: String = "")

// A round names its task. An older round only has the number in its brief, which counts the ticked tasks, so it holds
// while the tasks were done in order.
private fun SubChat.isOf(i: Int, tasks: List<SpecTask>): Boolean {
    val named = round?.task
    if (named != null) return named == tasks[i].text
    val brief = parseBrief(title)
    return brief?.of == tasks.size && brief.n == i + 1 && tasks.take(i).all { it.done }
}

fun buildTasks(tasks: List<SpecTask>, subs: List<SubChat>, working: Boolean): List<BuildTask> {
    val next = tasks.indexOfFirst { !it.done }
    return tasks.mapIndexed { i, t ->
        if (!t.done) {
            val doing = working && (t.doing || i == next)
            return@mapIndexed BuildTask(t.text, if (doing) TaskState.Doing else TaskState.Waiting)
        }
        val own = subs.filter { it.isOf(i, tasks) }
        BuildTask(
            t.text,
            TaskState.Done,
            own.lastOrNull { it.round != null }?.round?.line.orEmpty(),
            commitText(own.lastOrNull { it.commit != null }?.commit)
        )
    }
}

// The chat's build run, also when it is done.
fun buildRun(runs: List<ChatRun>, chat: String): ChatRun? =
    runs.lastOrNull { it.chatId == chat && it.kind == "build" && !it.spec.isNullOrEmpty() }
