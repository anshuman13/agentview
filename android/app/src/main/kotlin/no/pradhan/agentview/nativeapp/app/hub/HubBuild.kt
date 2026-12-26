package no.pradhan.agentview.nativeapp.app.hub

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.app.DESIGN_ROUTE
import no.pradhan.agentview.nativeapp.app.Place
import no.pradhan.agentview.nativeapp.chat.work.BuildFlow
import no.pradhan.agentview.nativeapp.net.BuildDecision
import no.pradhan.agentview.nativeapp.net.BuildDesign
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.BuildTranscript
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.chatScoped
import no.pradhan.agentview.nativeapp.net.enc
import no.pradhan.agentview.nativeapp.net.interruptCmd
import no.pradhan.agentview.nativeapp.net.parseEarlier
import no.pradhan.agentview.nativeapp.net.promptCmd
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.net.runCmd
import no.pradhan.agentview.nativeapp.net.sessionOf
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

// The design that a session drew, over its chat.
fun Hub.showDesignOf(session: String) {
    viewModelScope.launch {
        if (!openSaved(session)) return@launch
        go(chatPlace(store.wanted))
        showDesign(store.wanted)
    }
}

// The plan written last in the chat, or the one with this slug; null without one.
suspend fun Hub.buildPlan(chat: String, slug: String? = null): BuildPlan? =
    protocolJson.decodeFromString(api.get("/api/build/plan" + slug?.let { "?slug=${enc(it)}" }.orEmpty(), chat))

// A drawing or picture the plan names.
suspend fun Hub.planFile(chat: String, slug: String, name: String): ByteArray =
    api.bytes(chatScoped("/api/build/plan/file?slug=${enc(slug)}&name=${enc(name)}", chat))

// Your answer to a plan (PlanActs). What the server has against it is shown.
fun Hub.planAct(chat: String, slug: String, act: JsonObject, done: (Boolean) -> Unit = {}) =
    writes.run("The plan did not take it", {
        answers.sendNow(chat)
        api.post(planRoute(slug), act.toString(), chat)
    }, done)

// An answer to what the plan asks before the night, which goes out once its Undo is over.
fun Hub.answerPlan(key: String, chat: String, slug: String, line: String, act: JsonObject) {
    if (readOnly) return notify(READ_ONLY_SENT)
    answers.hold(key, chat, line, holdOn(origin.value, client) { it.post(planRoute(slug), act.toString(), chat) })
}

private fun planRoute(slug: String) = "/api/build/plan?slug=${enc(slug)}"

private fun runRoute(rest: String, run: String?) =
    "/api/build/run$rest" + run?.let { "?run=${enc(it)}" }.orEmpty()

// A build of the chat on the engine: without `run` the one that goes on now, else the newest; null without one.
suspend fun Hub.engineBuild(chat: String, run: String? = null): EngineBuild? =
    protocolJson.decodeFromString(api.get(runRoute("", run), chat))

// What the engine did and why, oldest first.
suspend fun Hub.buildHistory(chat: String, run: String): List<BuildDecision> =
    protocolJson.decodeFromString(api.get(runRoute("/history", run), chat))

// What the agent of a task or step did. before: the id of the event these come before. tryN: another try than the last.
suspend fun Hub.taskTranscript(
    chat: String,
    run: String,
    task: Int,
    tryN: Int? = null,
    before: String = "",
    limit: Int = TASK_EVENTS
): BuildTranscript {
    val which = "&task=$task&limit=$limit&before=${enc(before)}" + tryN?.let { "&try=$it" }.orEmpty()
    val body = api.get(runRoute("/task", run) + which, chat)
    val (events, earlier) = parseEarlier(body)
    return BuildTranscript(events, earlier, sessionOf(body))
}

private const val TASK_EVENTS = 150

// A drawing or a real picture one of the build's screens names.
suspend fun Hub.buildFile(chat: String, run: String, name: String): ByteArray =
    api.bytes(chatScoped(runRoute("/file", run) + "&name=${enc(name)}", chat))

// What you tell a build (BuildActs). What the server has against it is shown.
fun Hub.buildAct(chat: String, run: String, act: JsonObject, done: (Boolean) -> Unit = {}) =
    writes.run("The build did not take it", {
        answers.sendNow(chat)
        api.post(runRoute("", run), act.toString(), chat)
    }, done)

// An answer to a card of a build, which goes out once its Undo is over. key names the card.
fun Hub.answerBuild(key: String, chat: String, run: String, line: String, act: JsonObject) {
    if (readOnly) return notify(READ_ONLY_SENT)
    answers.hold(key, chat, line, holdOn(origin.value, client) { it.post(runRoute("", run), act.toString(), chat) })
}
