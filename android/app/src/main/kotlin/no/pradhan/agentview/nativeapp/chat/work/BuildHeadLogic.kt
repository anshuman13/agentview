package no.pradhan.agentview.nativeapp.chat.work

import no.pradhan.agentview.nativeapp.chat.ChatTone
import no.pradhan.agentview.nativeapp.chat.StatusLine
import no.pradhan.agentview.nativeapp.chat.statusLine
import no.pradhan.agentview.nativeapp.codex.autopilot.LOOK_AT_DESIGN
import no.pradhan.agentview.nativeapp.codex.autopilot.STOPPED_BY_YOU
import no.pradhan.agentview.nativeapp.codex.autopilot.asksDesign
import no.pradhan.agentview.nativeapp.codex.autopilot.hasDesign
import no.pradhan.agentview.nativeapp.codex.autopilot.phaseStep
import no.pradhan.agentview.nativeapp.codex.autopilot.waitsForYou
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo

// The state of a build under the title of its chat.
fun buildStand(run: ChatRun, live: LiveChat, session: SessionInfo?): StatusLine {
    val chat = statusLine(live, session)
    val step = phaseStep(run)?.takeIf { !hasTasks(run) }
    return when {
        chat.tone == ChatTone.Needs || waitsForYou(run) -> StatusLine("Needs you", ChatTone.Needs)
        chat.tone == ChatTone.Failed -> chat
        run.state == "paused" -> StatusLine("Paused", ChatTone.Warn)
        run.pausing -> StatusLine("Pausing", ChatTone.Running)
        run.state == "running" || chat.tone == ChatTone.Running -> StatusLine(step ?: "Working", ChatTone.Running)
        run.why == STOPPED_BY_YOU -> StatusLine("Stopped", ChatTone.Idle)
        else -> StatusLine("Done", ChatTone.Idle)
    }
}

// What the chat's menu has for its build. goOn is the label of the button that lets a paused one go on.
data class BuildMenu(
    val spec: Boolean,
    val design: Boolean,
    val pause: Boolean,
    val goOn: String?,
    val stop: Boolean
)

fun buildMenu(run: ChatRun) = BuildMenu(
    spec = !run.spec.isNullOrEmpty(),
    design = hasDesign(run),
    pause = run.state != "done" && run.state != "paused" && !run.pausing,
    // Only an answer about the design lets that go on.
    goOn = if (asksDesign(run)) null else buildState(run)?.takeIf { !it.off }?.action,
    stop = run.state != "done"
)

// The hint in the box of a build's chat. While its design waits, what you type asks for a change.
fun buildHint(run: ChatRun): String? = when {
    run.state == "paused" && run.why == LOOK_AT_DESIGN -> "Say what to change"
    run.engine -> "Message this chat"
    hasTasks(run) -> "Message the build"
    else -> null
}

// What stands over the tasks.
enum class FlowTop { Answer, Design, State, Step, Result }

// asks: the chat waits for an answer. inTask: a task holds what the build waits for.
fun flowTop(run: ChatRun, asks: Boolean, inTask: Boolean): FlowTop? = when {
    inTask -> null
    asks -> FlowTop.Answer
    asksDesign(run) -> FlowTop.Design
    run.state == "paused" -> FlowTop.State
    run.state == "done" -> FlowTop.Result
    phaseStep(run) != null -> FlowTop.Step
    else -> null
}

data class BuildResult(val title: String, val meta: String?)

private val DONE_PART = Regex("""\d+ of \d+ done(, )?""")

// How a build ended, without the count its title already gives.
fun buildResult(run: ChatRun, merged: Int, total: Int): BuildResult {
    val rest = run.why.replace(DONE_PART, "").trim().removeSuffix(":")
    return BuildResult(
        when {
            total == 0 -> "The build ended"
            merged < total -> "$merged of $total tasks are done"
            total == 1 -> "The task is done"
            else -> "All $total tasks are done"
        },
        rest.replaceFirstChar { it.uppercase() }.ifEmpty { null }
    )
}
