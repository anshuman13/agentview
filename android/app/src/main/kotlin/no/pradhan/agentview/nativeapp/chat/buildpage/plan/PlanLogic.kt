package no.pradhan.agentview.nativeapp.chat.buildpage.plan

import no.pradhan.agentview.nativeapp.chat.buildpage.Shot
import no.pradhan.agentview.nativeapp.chat.buildpage.planShot
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.PlanDecision
import no.pradhan.agentview.nativeapp.net.PlanPart
import no.pradhan.agentview.nativeapp.net.PlanScreen
import no.pradhan.agentview.nativeapp.net.PlanTask

// What stands on the page of a plan.

const val PHONE_APP = "phone"

// Every task in the order it is built.
fun planTasks(plan: BuildPlan): List<PlanTask> = plan.parts.flatMap { it.tasks }.sortedBy { it.n }

fun planTask(plan: BuildPlan, n: String): PlanTask? = planTasks(plan).firstOrNull { it.n.toString() == n }

fun partOfScreen(plan: BuildPlan, screen: String): PlanPart? =
    plan.parts.firstOrNull { p -> p.screens.any { it.id == screen } }

// The part of the task at this place.
fun partOfTask(plan: BuildPlan, n: String): PlanPart? =
    plan.parts.firstOrNull { p -> p.tasks.any { it.n.toString() == n } }

class Drawn(val screen: PlanScreen, val shot: Shot)

// The screens there is a picture of, those of the phone first.
fun drawnScreens(chat: String, plan: BuildPlan): List<Drawn> = plan.parts.flatMap { it.screens }
    .mapNotNull { s -> planShot(chat, plan, s)?.let { Drawn(s, it) } }
    .sortedBy { it.screen.app != PHONE_APP }

// A line under How it behaves. decision: the agent made it by itself, so you may want another.
data class Behaviour(val label: String?, val text: String, val decision: PlanDecision? = null)

fun sentence(text: String) = text.trim().let { if (it.isEmpty() || it.last() in ".!?") it else "$it." }

fun behaviours(plan: BuildPlan): List<Behaviour> {
    // Each of several parts says it on its own page.
    val parts = listOfNotNull(plan.parts.singleOrNull()).filter { it.notice.isNotBlank() }
        .map { Behaviour(null, sentence(it.notice)) }
    val decisions = plan.decisions.map { d ->
        Behaviour(null, listOf(d.what, d.why).map(::sentence).filter { it.isNotEmpty() }.joinToString(" "), d)
    }
    val note = plan.note?.let { Behaviour("Good to know", it) }
    val rest = plan.untouched.takeIf { it.isNotEmpty() }?.let { Behaviour("Not touched", it.joinToString(", ")) }
    return parts + decisions + listOfNotNull(note, rest)
}
