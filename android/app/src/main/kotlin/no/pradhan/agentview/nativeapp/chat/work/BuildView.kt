package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.ChatPanels
import no.pradhan.agentview.nativeapp.codex.autopilot.BUILD_APPROVE
import no.pradhan.agentview.nativeapp.codex.autopilot.asksDesign
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.ui.select

// The two views of a build's chat. Tasks is the base, the transcript is there when something asked for it.
enum class BuildView { Tasks, Transcript }

// The build of the chat on screen, for its header. view is null while it has only its transcript.
internal class BuildHead(val run: ChatRun, val view: BuildView?, val onView: (BuildView) -> Unit)

// The chat's newest build, also when it is done.
fun chatBuild(runs: List<ChatRun>, chat: String): ChatRun? = runs.lastOrNull { it.chatId == chat && it.kind == "build" }

// Its spec is written, also while it waits for Build all.
fun hasTasks(run: ChatRun) = !run.spec.isNullOrEmpty() && (run.phase != "spec" || run.why == BUILD_APPROVE)

// The view that shows, null for a chat that has only its transcript: no build, or one with neither tasks nor a design
// that waits for you. asked: something asked for the transcript.
fun buildView(run: ChatRun?, asked: Boolean): BuildView? = when {
    run == null || !(hasTasks(run) || asksDesign(run)) -> null
    asked -> BuildView.Transcript
    else -> BuildView.Tasks
}

internal fun Hub.showTranscript(chat: String) {
    transcriptOf.value = chat
}

// What Back does first in a build: false when it is on its tasks, and Back leaves the chat.
internal fun Hub.backToTasks(view: BuildView?): Boolean {
    if (view != BuildView.Transcript) return false
    findRequest.value = null
    transcriptOf.value = null
    return true
}

// The chat's build with the view that shows. finding: a find is open or waits for the messages.
@Composable
internal fun rememberBuildHead(hub: Hub, chat: String, panels: ChatPanels, finding: Boolean): BuildHead? {
    val run by hub.store.state.select(chat) { chatBuild(it.runs, chat) }
    val asked by hub.transcriptOf.collectAsStateWithLifecycle()
    val view = buildView(run, asked == chat || finding)
    TranscriptOnDemand(hub, chat, panels, finding)
    LaunchedEffect(chat, view) {
        if (view != BuildView.Tasks) return@LaunchedEffect
        // What the transcript told the header.
        hub.shell.reading.value = false
        panels.prompt = null
    }
    return run?.let {
        BuildHead(it, view) { to ->
            if (to == BuildView.Transcript) {
                hub.showTranscript(chat)
            } else {
                panels.find = false
                hub.backToTasks(view)
            }
        }
    }
}

// The transcript stays after the find or the jump to a turn that asked for it. Also opens the sheet a reply's Ask on
// the side asks for.
@Composable
private fun TranscriptOnDemand(hub: Hub, chat: String, panels: ChatPanels, finding: Boolean) {
    val jump by hub.jumpTurn.collectAsStateWithLifecycle()
    val turn by hub.showTurn.collectAsStateWithLifecycle()
    val side by hub.askSide.collectAsStateWithLifecycle()
    LaunchedEffect(chat, jump, turn, finding) {
        if (jump != null || turn != null || finding) hub.showTranscript(chat)
    }
    LaunchedEffect(side) {
        if (side == chat) panels.askSide = true
        hub.askSide.value = null
    }
}
