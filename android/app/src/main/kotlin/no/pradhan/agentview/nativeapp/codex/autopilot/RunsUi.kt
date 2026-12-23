package no.pradhan.agentview.nativeapp.codex.autopilot

import androidx.compose.runtime.Composable
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.StatusDot
import no.pradhan.agentview.nativeapp.ui.select

// Whether the build with this run waits for an answer about its design.
@Composable
fun asksDesign(hub: Hub, run: String?): Boolean =
    hub.store.state.select(run) { st -> st.runs.any { it.id == run && asksDesign(it) } }.value

// What is happening in the run now.
@Composable
fun RunNow(hub: Hub, run: ChatRun, live: LiveChat) {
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
    }
}
