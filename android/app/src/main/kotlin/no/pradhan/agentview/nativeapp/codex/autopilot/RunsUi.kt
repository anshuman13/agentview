package no.pradhan.agentview.nativeapp.codex.autopilot

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.runControl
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

// The run's head in a chat's Running sheet: Pause on a build that works, and Stop. What a paused build waits for is a
// button in the sheet.
@Composable
fun RunActions(hub: Hub, run: ChatRun) {
    if (run.kind == "build" && run.state != "paused" && !run.pausing) {
        IconBtn(
            "debug-pause",
            "Pause after this task",
            { hub.runControl(run, "pause") },
            enabled = !hub.readOnly
        )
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
