package no.pradhan.agentview.nativeapp.app.hub

import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.app.DESIGN_ROUTE
import no.pradhan.agentview.nativeapp.app.Place
import no.pradhan.agentview.nativeapp.chat.work.BuildFlow
import no.pradhan.agentview.nativeapp.net.BuildDesign
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.chatScoped
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.interruptCmd
import no.pradhan.agentview.nativeapp.net.promptCmd
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.net.runCmd
import java.util.UUID

// The lanes of the chat's newest build, null before it has a spec.
suspend fun Hub.buildFlow(chat: String): BuildFlow? =
    protocolJson.decodeFromString(api.get("/api/chat/build-flow", chat))

// A build's next tasks may use n helpers; sent without leaving the page.
fun Hub.setHelpers(chat: LiveChat, n: Int) =
    post(promptCmd("/build helpers $n", chat.running, UUID.randomUUID().toString()), chat.id)

// The design of the chat's newest build, null when it has none.
suspend fun Hub.buildDesign(chat: String): BuildDesign? =
    protocolJson.decodeFromString(api.get("/api/build/design", chat))

// A file the design names: a version's HTML or a picture.
suspend fun Hub.designFile(chat: String, name: String): ByteArray =
    api.bytes(chatScoped("/api/build/design/file?name=${enc(name)}", chat))

// Your answer to the design of a build; what the build says against it is shown.
fun Hub.designAct(chat: String, act: JsonObject, done: (Boolean) -> Unit = {}) =
    writes.run("The build did not take it", { api.post("/api/build/design", act.toString(), chat) }, done)

fun Hub.stopTurn(chat: String) = post(interruptCmd(), chat)

fun Hub.resumeBuild(run: ChatRun) = post(runCmd(run.id, "resume"), run.chatId)

// The design's page of a build's chat.
fun Hub.showDesign(chat: String) = go(Place(DESIGN_ROUTE, chat))
