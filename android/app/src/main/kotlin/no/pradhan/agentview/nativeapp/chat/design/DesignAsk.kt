package no.pradhan.agentview.nativeapp.chat.design

import no.pradhan.agentview.nativeapp.codex.autopilot.CHOOSE_PATH
import no.pradhan.agentview.nativeapp.codex.autopilot.LOOK_AT_BUILT
import no.pradhan.agentview.nativeapp.net.BuildDesign
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.DesignScreen
import no.pradhan.agentview.nativeapp.net.ScreenVersion

// A design that waits for you, as the build's Tasks say it. approve is the version its Approve takes, null when that
// is for the design's page to ask.
data class DesignAsk(val label: String, val title: String, val approve: ScreenVersion? = null)

// d is null until it is loaded.
fun designAsk(run: ChatRun, d: BuildDesign?): DesignAsk {
    val designed = d?.screens.orEmpty().filter { it.designed }
    val open = designed.filter { it.approved == null }
    return when {
        run.why == CHOOSE_PATH -> DesignAsk("Design", "Choose how the build starts")
        run.why == LOOK_AT_BUILT -> DesignAsk("Built screens", "The built screens wait for your approval")
        d == null || open.isEmpty() -> DesignAsk("Design", "The design waits for your approval")
        designed.size == 1 -> oneScreen(d, designed.single())
        else -> DesignAsk(
            "Design \u00b7 ${designed.size - open.size} of ${designed.size} approved",
            open.singleOrNull()?.let { "${it.name} waits for your approval" }
                ?: "${open.size} screens wait for your approval"
        )
    }
}

// Only the version the page would show can be approved from here.
private fun oneScreen(d: BuildDesign, s: DesignScreen): DesignAsk {
    val version = (designBody(d, running = false, pick = null) as? DesignBody.Version)?.version
    val shown = version?.let { versionAt(s, it) }?.takeIf { it == d.shown }
    return DesignAsk(
        if (shown == null) "Design" else "Design \u00b7 version ${shown.version}",
        "${s.name} waits for your approval",
        shown?.takeIf { canApprove(d, s, version, running = false) }
    )
}
