package no.pradhan.agentview.nativeapp.chat.design

import no.pradhan.agentview.nativeapp.net.BuildDesign
import no.pradhan.agentview.nativeapp.net.DesignScreen
import no.pradhan.agentview.nativeapp.net.DesignVersion

// The design while a turn of its build runs: what it says and what can be approved. running: such a turn runs.

// What happens to a screen while one of its finished versions is on show.
fun turnNote(d: BuildDesign, running: Boolean, pick: Pick?): String? {
    if (designBody(d, running, pick) !is DesignBody.Version) return null
    val s = pickedScreen(d, pick)
    val n = s?.let { drawnVersion(d, it) }
    return when {
        n == null -> null
        !running -> "Version $n is not finished"
        s.versions.any { it.version == n } -> "Changing version $n"
        else -> "Drawing version $n"
    }
}

// Why a finished version of this screen cannot be approved now. Any other turn leaves Approve open.
fun approveLock(d: BuildDesign, s: DesignScreen, running: Boolean): String? =
    drawnVersion(d, s)?.takeIf { running }?.let { "Approve waits for version $it" }

fun canApprove(d: BuildDesign, s: DesignScreen, v: DesignVersion, running: Boolean): Boolean {
    val open = v.problem == null && v.version != s.approved
    return open && d.stage() == DesignStage.Design && approveLock(d, s, running) == null
}

// The screen to look at once this one is approved: the next that waits for you and is not being drawn.
fun nextScreen(d: BuildDesign, running: Boolean, approved: String): DesignScreen? = d.screens
    .filter { it.designed && it.approved == null && it.versions.isNotEmpty() && it.id != approved }
    .firstOrNull { !running || drawnVersion(d, it) == null }
