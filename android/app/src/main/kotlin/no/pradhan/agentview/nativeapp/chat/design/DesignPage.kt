package no.pradhan.agentview.nativeapp.chat.design

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.buildDesign
import no.pradhan.agentview.nativeapp.app.hub.designAct
import no.pradhan.agentview.nativeapp.net.BuildDesign
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select

// The build whose design is shown. running: an agent works in its chat now.
@Immutable
internal class DesignFacts(
    val run: ChatRun,
    val design: BuildDesign,
    val running: Boolean,
    val frame: DesignFrame
) {
    val chat get() = run.chatId
}

internal fun Hub.answer(facts: DesignFacts, act: JsonObject, done: (Boolean) -> Unit = {}) =
    designAct(facts.chat, act, done)

@Composable
internal fun isDarkApp(hub: Hub): Boolean = when (hub.theme.collectAsStateWithLifecycle().value) {
    "dark" -> true
    "light" -> false
    else -> isSystemInDarkTheme()
}

// The design step of a build on a page of its own: how to start, the versions with their notes, and Compare. Everything
// but the text in the box is the server's, so it is the same after a restart and on the desktop.
@Composable
internal fun DesignPage(hub: Hub, chat: String, onBack: () -> Unit, frame: DesignFrame = WebFrame) {
    val run by hub.store.state.select(chat) { designRun(it.runs, chat) }
    val running by hub.store.state.select(chat) { st -> st.live.any { it.id == chat && it.running } }
    val (load, reload) = rememberLoad(chat, run?.id, run?.design?.at) { hub.buildDesign(chat) }
    // The last one stays while a changed one loads.
    var kept by remember(chat, run?.id) { mutableStateOf<BuildDesign?>(null) }
    LaunchedEffect(load.data) { load.data?.let { kept = it } }
    val design = load.data ?: kept
    val facts = run?.let { r -> design?.let { DesignFacts(r, it, running, frame) } }
    Column(Modifier.fillMaxSize()) {
        PageHeader(design?.title?.ifEmpty { null } ?: "Design", onBack) {
            design?.let {
                Text(
                    stepText(it),
                    Modifier.padding(horizontal = Tokens.sp4),
                    style = Type.footnote,
                    color = av.fgMuted
                )
            }
        }
        Hairline()
        when {
            facts != null -> DesignContent(hub, facts, Modifier.weight(1f))
            load.error.isNotEmpty() -> EmptyState("Design not loaded: ${load.error}", action = {
                Button("Retry", reload, size = ButtonSize.Sm)
            })
            load.busy -> Loading("Loading the design")
            else -> EmptyState("This chat has no build with a design")
        }
    }
}

@Composable
private fun DesignContent(hub: Hub, facts: DesignFacts, modifier: Modifier = Modifier) {
    val d = facts.design
    // What the server shows next counts over what you picked before.
    var pick by remember(d.step, d.shown, d.drawing) { mutableStateOf<Pick?>(null) }
    when (val body = designBody(d, facts.run.state == "running", pick)) {
        DesignBody.Choose -> DesignChoice(hub, facts, modifier)
        DesignBody.Compare -> DesignCompare(hub, facts, pick, { pick = it }, modifier)
        else -> DesignVersions(hub, facts, body, pick, { pick = it }, modifier)
    }
}
