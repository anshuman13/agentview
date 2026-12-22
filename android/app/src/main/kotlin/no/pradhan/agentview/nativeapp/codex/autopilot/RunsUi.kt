package no.pradhan.agentview.nativeapp.codex.autopilot

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.runControl
import no.pradhan.agentview.nativeapp.app.hub.showDesign
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.RowLabel
import no.pradhan.agentview.nativeapp.ui.StatusDot
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

// The run's head in a chat's Running sheet: Pause or Resume on a build, and Stop.
@Composable
fun RunActions(hub: Hub, run: ChatRun) {
    if (run.kind == "build") {
        val resume = { hub.runControl(run, "resume") }
        val pause = { hub.runControl(run, "pause") }
        if (asksDesign(run)) {
            IconBtn("paintcan", SHOW_DESIGN, { hub.showDesign(run.chatId) })
        } else if (run.state == "paused") {
            IconBtn(
                "debug-continue",
                if (run.why == BUILD_APPROVE) "Build all" else "Resume",
                resume,
                enabled = !hub.readOnly
            )
        } else if (!run.pausing) IconBtn("debug-pause", "Pause after this task", pause, enabled = !hub.readOnly)
    }
    IconBtn("debug-stop", "Stop", { hub.runControl(run, "stop") }, enabled = !hub.readOnly)
}

// Whether the build with this run waits for an answer about its design.
@Composable
fun asksDesign(hub: Hub, run: String?): Boolean =
    hub.store.state.select(run) { st -> st.runs.any { it.id == run && asksDesign(it) } }.value

// The run's rows: what is happening now, and the what line with its cost.
@Composable
fun RunRows(hub: Hub, run: ChatRun, live: LiveChat) {
    val state = loopNow(run, live.now)
    val working = live.running || live.agentList.isNotEmpty()
    Group {
        ListRow(
            state.title,
            nowMeta(state).ifEmpty { null },
            compact = true,
            leading = {
                StatusDot(
                    if (working) DotState.Running else outcomeDot(run.rounds.lastOrNull()?.outcome ?: "quiet")
                )
            },
        )
        ListRow(run.what, runCost(run), compact = true, stateSlot = false)
    }
}

@Composable
fun RunBadgeView(badge: RunBadge, run: LiveRun) = when (badge) {
    RunBadge.Needs -> Badge("Needs you", BadgeTone.Waiting)
    RunBadge.Paused -> Badge("Paused", BadgeTone.Waiting)
    RunBadge.Next -> {
        AvIcon("sync", null, Tokens.iconSm, Modifier.padding(end = Tokens.sp2), tint = av.fgMuted)
        RowLabel(run.nextAt?.let { clock(it) } ?: "Running")
    }
}

suspend fun Hub.openRun(run: ChatRun, report: String?): Boolean {
    report?.let { showTurn.value = it }
    return openChatOf(run.chatId, run.sessionId)
}

suspend fun Hub.openChatOf(chatId: String, sessionId: String): Boolean {
    if (store.state.value.live.any { it.id == chatId }) {
        open(chatId)
        return true
    }
    return openSaved(sessionId)
}
