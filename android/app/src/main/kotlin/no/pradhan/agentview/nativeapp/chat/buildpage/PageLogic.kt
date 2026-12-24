package no.pradhan.agentview.nativeapp.chat.buildpage

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.chat.ChatTone
import no.pradhan.agentview.nativeapp.chat.StatusLine
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.partOfScreen
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.planTask
import no.pradhan.agentview.nativeapp.chat.work.plainTitle
import no.pradhan.agentview.nativeapp.net.BuildNeeds
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.SessionPlan
import no.pradhan.agentview.nativeapp.ui.plural

// Which chats have the build page, what it shows and what its header says.

// run: the chat's newest build. One of the old loop keeps its own views until it is over and a newer plan is written.
fun hasBuildPage(plan: SessionPlan?, run: ChatRun?): Boolean = when {
    run == null -> plan != null
    run.engine -> true
    else -> plan != null && run.state == "done" && plan.at > (run.endedAt ?: run.startedAt)
}

// What fills the page. Each has its own file.
enum class Body { Plan, Picture, Part, Task, Running, Question, Accept, Result }

// id: the part, the screen of a picture, or the place of the task that is open or asks. A question about
// the check command has CHECK_ASK.
@Serializable
data class Opened(val body: Body, val id: String = "")

const val CHECK_ASK = "check"

// What you picked and opened on the page. pick: a build's id, PICK_PLAN, or nothing for what needs you or goes on now.
// screen: the one to look at when the build waits for Good, nothing for the first that waits.
@Serializable
data class PagePlace(val pick: String = "", val opened: List<Opened> = emptyList(), val screen: String = "")

const val PICK_PLAN = "plan"

// What a build waits for. n is the task or step that asks, null for the check command. step: one of the final check,
// which takes no words: it runs again or is skipped.
data class Question(
    val n: Int?,
    val title: String,
    val needs: BuildNeeds,
    val line: String? = null,
    val step: Boolean = false
) {
    val id get() = n?.toString() ?: CHECK_ASK
}

fun questions(b: EngineBuild): List<Question> =
    listOfNotNull(b.ask?.let { Question(null, "The check command", it.needs, it.line) }) +
        b.tasks.filter { it.state == "blocked" }.map { Question(it.n, plainTitle(it.text), it.needs ?: BuildNeeds()) } +
        b.steps.filter { it.state == "blocked" }.map { Question(it.n, it.name, it.needs ?: BuildNeeds(), step = true) }

// The screens you answer with Good or Send back, also once you did.
fun askedScreens(b: EngineBuild): List<BuildScreen> = b.screens.filter { it.waits || it.accepted || it.back != null }

fun shownScreen(b: EngineBuild, place: PagePlace): BuildScreen? {
    val asked = askedScreens(b)
    return asked.firstOrNull { it.id == place.screen } ?: asked.firstOrNull { it.waits } ?: asked.firstOrNull()
}

private fun buildBody(b: EngineBuild): Opened {
    val asks = if (b.needsYou) questions(b).firstOrNull() else null
    return when {
        asks != null -> Opened(Body.Question, asks.id)
        b.screens.any { it.waits } -> Opened(Body.Accept)
        b.result != null -> Opened(Body.Result)
        else -> Opened(Body.Running)
    }
}

// The page with nothing opened on it. A build that asks you something goes before a plan that waits for Build all.
fun baseOf(plan: BuildPlan?, build: EngineBuild?, pick: String): Opened? {
    val own = build?.let(::buildBody)
    val planFirst = when (pick) {
        PICK_PLAN -> true
        "" -> own == null || (plan?.started == false && own.body != Body.Question)
        else -> own == null
    }
    return if (plan != null && planFirst) Opened(Body.Plan) else own
}

private fun isOnPlan(o: Opened, plan: BuildPlan) = when (o.body) {
    Body.Task -> planTask(plan, o.id) != null
    Body.Picture -> partOfScreen(plan, o.id) != null
    else -> false
}

// What is opened stays only while it is there: an answered question goes, and so does a part a new plan dropped.
private fun isThere(o: Opened, base: Opened, plan: BuildPlan?, build: EngineBuild?): Boolean = when {
    base.body == Body.Plan -> plan != null && isOnPlan(o, plan)
    build == null -> false
    else -> when (o.body) {
        Body.Part -> build.parts.any { it.id == o.id }
        Body.Task -> (build.tasks.map { it.n } + build.steps.map { it.n }).any { it.toString() == o.id }
        Body.Question -> questions(build).any { it.id == o.id }
        Body.Running -> true
        Body.Result -> build.result != null
        Body.Plan, Body.Picture, Body.Accept -> false
    }
}

fun openedOn(plan: BuildPlan?, build: EngineBuild?, place: PagePlace): List<Opened> {
    val base = baseOf(plan, build, place.pick) ?: return emptyList()
    return place.opened.filter { isThere(it, base, plan, build) }
}

fun shownOn(plan: BuildPlan?, build: EngineBuild?, place: PagePlace): Opened? =
    openedOn(plan, build, place).lastOrNull() ?: baseOf(plan, build, place.pick)

// The title and the line under it, which starts with the state.
data class PageHead(val title: String, val status: StatusLine? = null, val rest: List<String> = emptyList())

private fun quiet(text: String) = StatusLine(text, ChatTone.Idle)

private fun buildStatus(b: EngineBuild): StatusLine = when {
    b.needsYou -> StatusLine("Needs you", ChatTone.Needs)
    b.state == "running" -> StatusLine("Running", ChatTone.Running)
    b.state == "pausing" -> StatusLine("Pausing", ChatTone.Running)
    b.state == "paused" -> StatusLine("Paused", ChatTone.Warn)
    else -> quiet(b.state.replaceFirstChar { it.uppercase() })
}

private val TASK_WORDS = mapOf(
    "building" to "Building",
    "ready" to "Waits for its merge",
    "merging" to "Merging",
    "checking" to "Testing",
    "blocked" to "Needs you",
    "aside" to "Set aside",
    "done" to "Done",
    "running" to "Running"
)

// The state of a task or step in words. One this app does not know reads as waiting.
fun taskWord(state: String) = TASK_WORDS[state] ?: "Waiting"

private fun taskStatus(state: String) =
    StatusLine(taskWord(state), if (state == "blocked") ChatTone.Needs else ChatTone.Idle)

private fun buildHead(b: EngineBuild, time: String) =
    PageHead(b.title, buildStatus(b), listOfNotNull("${b.done} of ${b.total}", time.ifEmpty { null }))

// A picture has the name of its part, everything else the plan's own.
private fun planHead(plan: BuildPlan, shown: Opened): PageHead {
    val part = if (shown.body == Body.Picture) partOfScreen(plan, shown.id) else null
    return PageHead(part?.name ?: plan.title)
}

private fun taskHead(b: EngineBuild, id: String): PageHead? =
    b.tasks.firstOrNull { it.n.toString() == id }
        ?.let { PageHead(plainTitle(it.text), taskStatus(it.state), listOf("Task $id")) }
        ?: b.steps.firstOrNull { it.n.toString() == id }?.let { PageHead(it.name, taskStatus(it.state)) }

private fun partHead(b: EngineBuild, id: String): PageHead? = b.parts.firstOrNull { it.id == id }?.let {
    PageHead(it.name.ifEmpty { b.title }, rest = listOf("${it.done} of ${plural(it.tasks.size, "task")} done"))
}

private fun screenHead(b: EngineBuild, place: PagePlace): PageHead? = shownScreen(b, place)?.let { screen ->
    val asked = askedScreens(b)
    PageHead(screen.name, rest = listOf("Screen ${asked.indexOf(screen) + 1} of ${asked.size}"))
}

// time: how long the build took so far, as in "48m".
fun pageHead(plan: BuildPlan?, build: EngineBuild?, place: PagePlace, time: String): PageHead? {
    val shown = shownOn(plan, build, place) ?: return null
    return if (baseOf(plan, build, place.pick)?.body == Body.Plan) {
        plan?.let { planHead(it, shown) }
    } else {
        build?.let { openHead(it, shown, place) ?: buildHead(it, time) }
    }
}

private fun openHead(b: EngineBuild, shown: Opened, place: PagePlace): PageHead? = when (shown.body) {
    Body.Part -> partHead(b, shown.id)
    Body.Task -> taskHead(b, shown.id)
    Body.Accept -> screenHead(b, place)
    else -> null
}
