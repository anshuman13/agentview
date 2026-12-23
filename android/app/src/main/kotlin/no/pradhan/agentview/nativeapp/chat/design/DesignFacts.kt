package no.pradhan.agentview.nativeapp.chat.design

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.designAct
import no.pradhan.agentview.nativeapp.net.BuildDesign
import no.pradhan.agentview.nativeapp.net.ChatRun

// The build whose design is shown. running: an agent works in its chat now.
@Immutable
internal class DesignFacts(
    val run: ChatRun,
    val design: BuildDesign,
    val running: Boolean,
    val frame: DesignFrame
) {
    val chat get() = run.chatId

    // A turn of the build itself runs.
    val building get() = run.state == "running"
}

internal fun Hub.answer(facts: DesignFacts, act: JsonObject, done: (Boolean) -> Unit = {}) =
    designAct(facts.chat, act, done)
