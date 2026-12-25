package no.pradhan.agentview.nativeapp.chat.buildpage

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.partOfScreen
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.partOfTask
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.planTask
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.SessionPlan
import no.pradhan.agentview.nativeapp.net.Subtask

// Which chats have the build page, what it shows and what its header says.

// run: the chat's newest build. One of the old loop keeps its own views until it is over and a newer plan is written.
fun hasBuildPage(plan: SessionPlan?, run: ChatRun?): Boolean = when {
    run == null -> plan != null
    run.engine -> true
    else -> plan != null && run.state == "done" && plan.at > (run.endedAt ?: run.startedAt)
}

// What fills the page. Each has its own file.
// Agent: the chat of a task's agent.
enum class Body { Plan, Picture, Part, Task, Subtask, Agent, Running }

// id: the part, the screen of a picture, or the place of the task that is open.
@Serializable
data class Opened(val body: Body, val id: String = "")

// A subtask has the place of its task and its own in that task's list.
fun subtaskId(task: Int, at: Int) = "$task/$at"

private fun taskOf(id: String) = id.substringBefore('/')

private fun <T> List<T>.at(id: String): T? = id.substringAfter('/').toIntOrNull()?.let(::getOrNull)

fun planSubtask(plan: BuildPlan, id: String): Subtask? = planTask(plan, taskOf(id))?.subtasks?.at(id)

fun builtSubtask(b: EngineBuild, id: String): Subtask? =
    b.tasks.firstOrNull { it.n.toString() == taskOf(id) }?.subtasks?.at(id)

// What you picked and opened on the page. pick: a build's id, PICK_PLAN, or nothing for what needs you or goes on now.
// note: what you write to send the open task's screen back, null while you don't. night: you pressed Build overnight.
@Serializable
data class PagePlace(
    val pick: String = "",
    val opened: List<Opened> = emptyList(),
    val note: String? = null,
    val night: Boolean = false
)

const val PICK_PLAN = "plan"

// The page with nothing opened on it. A build that asks you something goes before a plan that waits for Build all.
fun baseOf(plan: BuildPlan?, build: EngineBuild?, pick: String): Opened? {
    val own = build?.let { Opened(Body.Running) }
    val asks = build?.needsYou == true
    val planFirst = when (pick) {
        PICK_PLAN -> true
        "" -> own == null || (plan?.started == false && !asks)
        else -> own == null
    }
    return if (plan != null && planFirst) Opened(Body.Plan) else own
}

private fun isOnPlan(o: Opened, plan: BuildPlan) = when (o.body) {
    Body.Part -> plan.parts.any { it.id == o.id }
    Body.Task -> planTask(plan, o.id) != null
    Body.Subtask -> planSubtask(plan, o.id) != null
    Body.Picture -> partOfScreen(plan, o.id) != null
    else -> false
}

private fun workAt(b: EngineBuild, id: String) = id.toIntOrNull()?.let { workOf(b, it) }

// What is opened stays only while it is there: a part a new plan dropped goes.
private fun isThere(o: Opened, base: Opened, plan: BuildPlan?, build: EngineBuild?): Boolean = when {
    base.body == Body.Plan -> plan != null && isOnPlan(o, plan)
    build == null -> false
    else -> when (o.body) {
        Body.Part -> build.parts.any { it.id == o.id }
        Body.Task -> workAt(build, o.id) != null
        Body.Agent -> workAt(build, o.id)?.hasAgent == true
        Body.Running -> true
        Body.Subtask -> builtSubtask(build, o.id) != null
        Body.Picture -> build.screens.any { it.id == o.id }
        Body.Plan -> false
    }
}

fun openedOn(plan: BuildPlan?, build: EngineBuild?, place: PagePlace): List<Opened> {
    val base = baseOf(plan, build, place.pick) ?: return emptyList()
    return place.opened.filter { isThere(it, base, plan, build) }
}

fun shownOn(plan: BuildPlan?, build: EngineBuild?, place: PagePlace): Opened? =
    openedOn(plan, build, place).lastOrNull() ?: baseOf(plan, build, place.pick)

private val TASK_WORDS = mapOf(
    "building" to "Building",
    "ready" to "Waits for its merge",
    "merging" to "Merging",
    "paused" to "Paused",
    "blocked" to "Needs you",
    "aside" to "Left out",
    "done" to "Done",
    "running" to "Running"
)

// The state of a task or step in words. One this app does not know reads as waiting.
fun taskWord(state: String) = TASK_WORDS[state] ?: "Waiting"

// A picture has the name of its part, and so does a task of a plan with several.
private fun planTitle(plan: BuildPlan, shown: Opened) = when (shown.body) {
    Body.Picture -> partOfScreen(plan, shown.id)
    Body.Part -> plan.parts.firstOrNull { it.id == shown.id }
    Body.Task, Body.Subtask -> partOfTask(plan, taskOf(shown.id)).takeIf { plan.parts.size > 1 }
    else -> null
}?.name ?: plan.title

// The page of a task has its own name under the feature's.
private fun featureTitle(b: EngineBuild, id: String): String? =
    id.toIntOrNull()?.takeIf { onlyFeature(b) == null }?.let { featureOf(b, it) }?.name?.ifEmpty { null }

fun pageTitle(plan: BuildPlan?, build: EngineBuild?, place: PagePlace): String? {
    val shown = shownOn(plan, build, place) ?: return null
    val onPlan = baseOf(plan, build, place.pick)?.body == Body.Plan
    return if (onPlan) plan?.let { planTitle(it, shown) } else build?.let { openTitle(it, shown) ?: it.title }
}

private fun openTitle(b: EngineBuild, shown: Opened): String? = when (shown.body) {
    Body.Part -> b.parts.firstOrNull { it.id == shown.id }?.name?.ifEmpty { null }
    Body.Task, Body.Subtask -> featureTitle(b, taskOf(shown.id))
    Body.Picture -> {
        val part = b.screens.firstOrNull { it.id == shown.id }?.part
        b.parts.firstOrNull { it.id == part }?.name
    }
    Body.Agent -> shown.id.toIntOrNull()?.let { workRow(b, it, emptySet()) }?.name
    else -> null
}
