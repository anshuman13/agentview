package no.pradhan.agentview.nativeapp.chat.design

import no.pradhan.agentview.nativeapp.codex.autopilot.LOOK_AT_BUILT
import no.pradhan.agentview.nativeapp.net.BuildDesign
import no.pradhan.agentview.nativeapp.net.BuiltScreen
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.DesignPicture
import no.pradhan.agentview.nativeapp.net.DesignScreen
import no.pradhan.agentview.nativeapp.net.DesignVersion

// What Compare shows of a built screen, and what it asks.

private fun isAsked(s: DesignScreen) = s.waits && !s.accepted

fun comparedScreen(d: BuildDesign, pick: Pick?): DesignScreen? =
    d.screens.firstOrNull { it.id == pick?.screen } ?: d.screens.firstOrNull { isAsked(it) && it.back == null }
        ?: d.screens.firstOrNull { it.built != null } ?: d.screens.firstOrNull()

// Your answer is asked, also in place of a Send back that has not started.
fun takesLook(s: DesignScreen, run: ChatRun, running: Boolean) =
    isAsked(s) && run.state == "paused" && !running && run.why == LOOK_AT_BUILT

fun builtStates(b: BuiltScreen): List<String> =
    DESIGN_STATES.filter { st -> b.pictures.any { it.state == st } || b.differences.any { it.state == st } }

// The version you approved, which the built screen is compared with.
fun approvedVersion(s: DesignScreen): DesignVersion? = s.versions.firstOrNull { it.version == s.approved }

// What stands over the built picture: "Approved, version 3".
fun designedLabel(s: DesignScreen): String = when {
    s.approved != null -> "Approved, version ${s.approved}"
    s.beforeBuild.isNotEmpty() && !s.undesigned -> "Before"
    else -> "Not designed"
}

// The picture of a state in the app's theme, else in the other one.
fun pictureOf(all: List<DesignPicture>, state: String, dark: Boolean): DesignPicture? {
    val own = all.filter { it.state == state }
    return own.firstOrNull { it.theme == if (dark) "dark" else "light" } ?: own.firstOrNull()
}

// "Work, 2 of 4 screens. Checked by an agent that did not build it."
fun compareFoot(d: BuildDesign, s: DesignScreen): String {
    val at = if (d.screens.size == 1) "" else ", ${d.screens.indexOf(s) + 1} of ${d.screens.size} screens"
    val checked = if (s.built == null) "Not compared yet." else "Checked by an agent that did not build it."
    return "${s.name}$at. $checked"
}

// Why a screen shows no picture of what was built.
fun missingPicture(b: BuiltScreen?): String = b?.problem?.ifEmpty { null }
    ?: if (b == null) "The built screen is not compared yet" else "There is no picture of this state"

// Send back needs a note when the check found nothing.
fun needsNote(s: DesignScreen) = s.built?.differences.isNullOrEmpty()
