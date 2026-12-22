package no.pradhan.agentview.nativeapp.app.hub

import no.pradhan.agentview.nativeapp.chat.work.BuildFlow
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.promptCmd
import no.pradhan.agentview.nativeapp.net.protocolJson
import java.util.UUID

// The lanes of the chat's newest build, null before it has a spec.
suspend fun Hub.buildFlow(chat: String): BuildFlow? =
    protocolJson.decodeFromString(api.get("/api/chat/build-flow", chat))

// A build's next tasks may use n helpers; sent without leaving the page.
fun Hub.setHelpers(chat: LiveChat, n: Int) =
    post(promptCmd("/build helpers $n", chat.running, UUID.randomUUID().toString()), chat.id)
