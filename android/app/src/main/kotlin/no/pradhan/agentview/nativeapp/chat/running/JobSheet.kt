package no.pradhan.agentview.nativeapp.chat.running

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.runControl
import no.pradhan.agentview.nativeapp.codex.autopilot.RunNow
import no.pradhan.agentview.nativeapp.codex.autopilot.loopNow
import no.pradhan.agentview.nativeapp.codex.autopilot.runLine
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// How the coding job of a chat goes. It has no page of its own.
@Composable
internal fun JobSheet(hub: Hub, run: ChatRun, live: LiveChat, onDismiss: () -> Unit) = Sheet(
    onDismiss,
    title = "Run",
    padded = false,
    full = false,
    action = { IconBtn("debug-stop", "Stop", { hub.runControl(run, "stop") }, enabled = !hub.readOnly) }
) {
    val line = listOfNotNull(runLine(run), loopNow(run, live.now).next?.let { "next $it" }).joinToString(" \u00b7 ")
    Text(
        line,
        Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp4),
        style = Type.footnote,
        color = av.fgMuted
    )
    RunNow(hub, run, live)
}
