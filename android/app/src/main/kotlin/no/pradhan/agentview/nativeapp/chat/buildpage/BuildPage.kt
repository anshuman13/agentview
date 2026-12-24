package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.buildAct
import no.pradhan.agentview.nativeapp.app.hub.buildPlan
import no.pradhan.agentview.nativeapp.app.hub.engineBuild
import no.pradhan.agentview.nativeapp.app.hub.planAct
import no.pradhan.agentview.nativeapp.app.hub.showTranscript
import no.pradhan.agentview.nativeapp.chat.ChatPanels
import no.pradhan.agentview.nativeapp.chat.HeaderFacts
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.PlanNotes
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.SessionPlan
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select

// What the page's header and menu need of the chat. title: of the chat, until the plan or build is read.
internal class PageChat(
    val title: String,
    val cwd: String,
    val saved: Boolean,
    val panels: ChatPanels,
    val facts: HeaderFacts
)

// The page of a chat that has a plan or a build on the engine: what the server says of them, and what you opened.
@Stable
internal class BuildPage(val hub: Hub, val chat: String, saved: PagePlace) {
    var place by mutableStateOf(saved)
        private set

    // The newest plan, and the build that is picked or goes on now. The last ones stay while changed ones load.
    var plan by mutableStateOf<BuildPlan?>(null)
        private set
    var build by mutableStateOf<EngineBuild?>(null)
        private set

    // What you point at on the drawings of the plan.
    val notes = PlanNotes({ plan }, ::tellPlan)

    // Both were asked for once, so what is missing is not there or did not load.
    var ready by mutableStateOf(false)
        private set
    var error by mutableStateOf("")
        private set
    var reload: () -> Unit = {}
        private set

    // When you last looked at the running build, and whether you do in this visit (LastLook.kt).
    var since by mutableLongStateOf(0L)
    var looked = false

    val shown: Opened? by derivedStateOf { shownOn(plan, build, place) }

    // The plan is shown, or a part of it.
    val onPlan: Boolean by derivedStateOf { baseOf(plan, build, place.pick)?.body == Body.Plan }

    val canGoBack: Boolean by derivedStateOf { openedOn(plan, build, place).isNotEmpty() }

    // Over what is shown. Back closes it.
    fun open(body: Body, id: String = "") {
        place = place.copy(opened = openedOn(plan, build, place) + Opened(body, id))
    }

    // In place of what was opened last, such as the next part.
    fun swap(body: Body, id: String = "") {
        place = place.copy(opened = openedOn(plan, build, place).dropLast(1) + Opened(body, id))
    }

    fun back() {
        place = place.copy(opened = openedOn(plan, build, place).dropLast(1))
    }

    // Another build of the chat, or its plan (PICK_PLAN).
    fun pick(id: String) {
        place = PagePlace(pick = id)
    }

    // What a line of the conversation is about. The build it is of stays on show without a pick when it was.
    fun show(said: Said) {
        // A plan that was started is no page any more, but its build is.
        if (said.about == PLAN_READY) return pick(if (plan?.started == true) "" else PICK_PLAN)
        val shows = !onPlan && build?.id == said.run
        place = PagePlace(if (shows) place.pick else said.run, openedBy(said))
    }

    // The screen to answer with Good or Send back; without an id the first that waits.
    fun lookAt(screen: String = "") {
        place = place.copy(screen = screen)
    }

    // The conversation, over the page.
    fun talk() = hub.showTranscript(chat)

    // The conversation with the start of a message in its box, which is there once however often you come back.
    fun talkAbout(start: String) {
        if (start.trim() !in hub.draft(chat)) hub.useAgain(chat, start)
        talk()
    }

    // Sends one of PlanActs. A refusal is shown as a notice.
    fun tellPlan(act: JsonObject, done: (Boolean) -> Unit = {}) {
        plan?.let { hub.planAct(chat, it.slug, act, done) } ?: done(false)
    }

    // Sends one of BuildActs. A refusal is shown as a notice.
    fun tellBuild(act: JsonObject, done: (Boolean) -> Unit = {}) {
        build?.let { hub.buildAct(chat, it.id, act, done) } ?: done(false)
    }

    fun loaded(newPlan: Loaded<BuildPlan?>, newBuild: Loaded<EngineBuild?>, again: () -> Unit) {
        if (newPlan.isThere()) plan = newPlan.data
        if (newBuild.isThere()) build = newBuild.data
        error = newPlan.error.ifEmpty { newBuild.error }
        reload = again
        if (ready || newPlan.busy || newBuild.busy) return
        ready = true
        // You come to the page to answer what it asks, not to what was open last time.
        if (baseOf(plan, build, place.pick)?.body == Body.Question) place = place.copy(opened = emptyList())
    }

    companion object {
        fun saver(hub: Hub, chat: String) = Saver<BuildPage, String>(
            { protocolJson.encodeToString(it.place) },
            { BuildPage(hub, chat, protocolJson.decodeFromString(it)) }
        )
    }
}

private fun Loaded<*>.isThere() = !busy && error.isEmpty()

// The page of the chat, null for one that has only its conversation or a build of the old loop. run: its newest build.
@Composable
internal fun rememberBuildPage(hub: Hub, chat: String, plan: SessionPlan?, run: ChatRun?): BuildPage? {
    if (!hasBuildPage(plan, run)) return null
    val page = rememberSaveable(chat, saver = BuildPage.saver(hub, chat)) { BuildPage(hub, chat, PagePlace()) }
    LoadPage(page, plan)
    KeepLook(page)
    return page
}

// Reads the plan again when its `at` changes and the build when `specAt` of one of the chat's builds does.
@Composable
private fun LoadPage(page: BuildPage, plan: SessionPlan?) {
    val hub = page.hub
    val chat = page.chat
    val runs by hub.store.state.select(chat) { st ->
        st.runs.filter { it.chatId == chat && it.engine }.map { Triple(it.id, it.specAt, it.state) }
    }
    val pick = page.place.pick.takeIf { it.isNotEmpty() && it != PICK_PLAN }
    val (newPlan, planAgain) = rememberLoad(chat, plan) { plan?.let { hub.buildPlan(chat, it.slug) } }
    val (newBuild, buildAgain) = rememberLoad(chat, runs, pick) {
        if (runs.isEmpty()) null else hub.engineBuild(chat, pick)
    }
    val again = {
        planAgain()
        buildAgain()
    }
    LaunchedEffect(newPlan, newBuild) { page.loaded(newPlan, newBuild, again) }
    val connected by hub.connected.collectAsStateWithLifecycle()
    LaunchedEffect(connected) { if (connected && page.error.isNotEmpty()) again() }
}
