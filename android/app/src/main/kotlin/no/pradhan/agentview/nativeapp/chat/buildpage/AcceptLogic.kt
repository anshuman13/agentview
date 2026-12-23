package no.pradhan.agentview.nativeapp.chat.buildpage

import no.pradhan.agentview.nativeapp.chat.design.DESIGN_STATES
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.DesignDifference
import no.pradhan.agentview.nativeapp.net.EndCheck
import no.pradhan.agentview.nativeapp.net.EndPart
import no.pradhan.agentview.nativeapp.net.EngineBuild

// What accepting a screen and the result say.

// The next screen that waits once `screen` is answered: one after it first, then one before it.
fun nextWaiting(b: EngineBuild, screen: String): String? {
    val asked = askedScreens(b)
    val at = asked.indexOfFirst { it.id == screen }
    return (asked.drop(at + 1) + asked.take(at.coerceAtLeast(0))).firstOrNull { it.waits }?.id
}

// The states there is a drawing, a picture or a difference of.
fun statesOf(s: BuildScreen): List<String> {
    val seen = s.drawing?.states.orEmpty() + s.real?.pictures.orEmpty().map { it.state } +
        s.compared?.differences.orEmpty().map { it.state }
    return DESIGN_STATES.filter { it in seen }
}

fun differencesOf(s: BuildScreen): List<DesignDifference> = s.compared?.differences.orEmpty()

// What stands under "What differs" without a difference.
fun noDifference(s: BuildScreen): String? = when {
    s.compared == null -> "It was not compared with its drawing."
    differencesOf(s).isEmpty() && s.compared.problem == null -> "Nothing the check found."
    else -> null
}

fun partWord(part: EndPart, screens: List<BuildScreen>): String {
    val asked = screens.filter { it.part == part.id && (it.waits || it.accepted || it.back != null) }
    return when {
        part.state == "aside" -> "Not built"
        part.state == "partly" -> "Partly built"
        asked.isNotEmpty() && asked.all { it.accepted } -> "Accepted"
        else -> "Built"
    }
}

// How the check command ended. One that did not run is named under Not checked.
fun checkLine(check: EndCheck): String? {
    val command = check.command ?: "The check command"
    return when (check.result) {
        "passed" -> "$command passed"
        "failed" -> "$command failed"
        else -> null
    }
}
