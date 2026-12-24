package no.pradhan.agentview.nativeapp.chat.buildpage.night

import no.pradhan.agentview.nativeapp.chat.buildpage.LOOK
import no.pradhan.agentview.nativeapp.chat.buildpage.Question
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.sentence
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.codexZone
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.BuildProblem
import no.pradhan.agentview.nativeapp.net.BuildTask
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.NightQuestion
import no.pradhan.agentview.nativeapp.net.NotBuilt
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale

// What the page says of a build with a stop time, and of what was not built.

// It runs by itself until its stop time.
fun isNight(b: EngineBuild, now: Long): Boolean = b.state == "running" && b.why == null && (b.until ?: 0) > now

// How long it runs, or why it ended or does not go on.
fun nightLine(b: EngineBuild, now: Long): String? =
    b.why ?: b.until?.takeIf { isNight(b, now) }?.let { "Runs until ${clock(it)}" }

// What waits for you, in the order of its cards: the questions, then what was not built, then what could not be fixed.
internal class Waiting(val asks: List<Question>, val missing: List<Missing>, val problems: List<BuildProblem>) {
    val count get() = asks.size + missing.size + problems.size
}

// The page of the search for more work, whichever search it was.
fun lookAt(b: EngineBuild): Int? = b.steps.lastOrNull { it.kind == LOOK }?.n

// Something that was not built, with its card. feature or task: what Leave it out takes.
data class Missing(
    val name: String,
    val title: String,
    val text: String,
    val out: Boolean,
    val again: String?,
    val feature: String? = null,
    val task: Int? = null
)

private const val REST = "build_rest"
private const val OUT = "set_aside"
private const val DAY_MS = 86_400_000L

private fun goesOn(from: Double, now: Long): String {
    val at = from.toLong()
    val day = DateTimeFormatter.ofPattern("EEEE", Locale.ENGLISH).format(Instant.ofEpochMilli(at).atZone(codexZone))
    return "It can go on from ${if (at - now < DAY_MS) clock(at) else "$day ${clock(at)}"}."
}

private fun textOf(it: NotBuilt, now: Long) =
    listOfNotNull(sentence(it.why), it.from?.takeIf { at -> at > now }?.let { at -> goesOn(at, now) }).joinToString(" ")

// Build the rest takes everything that was not built, so it is only Try again when this is all of it.
private fun againLabel(b: EngineBuild, it: NotBuilt, tried: Boolean): String? = when {
    REST !in it.acts -> null
    tried && b.parts.count { p -> p.notBuilt?.acts.orEmpty().contains(REST) } <= 1 -> "Try again"
    else -> "Build the rest"
}

private fun missingTasks(b: EngineBuild, part: BuildPart) =
    b.tasks.filter { it.n in part.tasks && it.notBuilt?.out == false }

fun missingFeature(b: EngineBuild, part: BuildPart, now: Long): Missing? {
    val it = part.notBuilt?.takeIf { !it.out } ?: return null
    val left = missingTasks(b, part)
    val title = if (left.isNotEmpty() && left.all { t -> t.fix != null }) "was not fixed" else "was not built"
    val again = againLabel(b, it, left.any { t -> t.tries.isNotEmpty() })
    return Missing(part.name, "This feature $title", textOf(it, now), OUT in it.acts, again, feature = part.id)
}

fun missingTask(b: EngineBuild, task: BuildTask, now: Long): Missing? {
    val it = task.notBuilt?.takeIf { !it.out } ?: return null
    val again = againLabel(b, it, task.tries.isNotEmpty())
    val title = if (task.fix != null) "This was not fixed" else "This task was not built"
    return Missing(task.text, title, textOf(it, now), OUT in it.acts, again, task = task.n)
}

// Those the page of the build leads you through: the ones that can go on now. The others say why on their own page.
// asked: the features whose question comes first.
fun missingNow(b: EngineBuild, asked: Set<String>, now: Long): List<Missing> =
    b.parts.filter { it.id !in asked }.mapNotNull { missingFeature(b, it, now) }.filter { it.again != null }

// What a plan asks before the night. A command is named after its task, and a question after its feature.
fun askedBy(plan: BuildPlan, q: NightQuestion): String {
    val part = plan.parts.firstOrNull { it.id == q.part }
    val task = plan.parts.flatMap { it.tasks }.firstOrNull { it.n == q.task }?.name
    val name = if (q.kind == "question" && plan.parts.size > 1) part?.name ?: task else task
    return name.orEmpty()
}

// What the search did with a thing it found.
fun didWith(part: BuildPart): String = when {
    part.found?.plan != null -> "A new feature, so only the plan was written."
    part.notBuilt?.removed == true -> "A small change that you removed."
    part.state == "done" -> "A small change, so it was built."
    part.notBuilt != null -> "A small change, but it was not built."
    else -> "A small change, so it is being built."
}
