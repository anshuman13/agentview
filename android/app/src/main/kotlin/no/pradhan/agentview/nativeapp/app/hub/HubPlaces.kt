package no.pradhan.agentview.nativeapp.app.hub

import no.pradhan.agentview.nativeapp.app.CHAT_ROUTE
import no.pradhan.agentview.nativeapp.app.Place
import no.pradhan.agentview.nativeapp.app.Tab
import no.pradhan.agentview.nativeapp.chat.work.buildView
import no.pradhan.agentview.nativeapp.chat.work.chatBuild
import no.pradhan.agentview.nativeapp.codex.CodexState

fun Hub.go(to: Place) = move { it.go(to) }

// A chat without a build has only its transcript, so there it is no place of its own.
fun Hub.chatPlace(chat: String, transcript: Boolean = false) = Place(
    CHAT_ROUTE,
    chat,
    transcript = transcript && buildView(chatBuild(store.state.value.runs, chat), asked = true) != null
)

fun Hub.showTranscript(chat: String) {
    val top = history.value.top
    if (top.route == CHAT_ROUTE && top.id == chat) go(chatPlace(chat, transcript = true))
}

// Beside a chat in a wide window Sessions is on screen already, so Back from the chat passes it.
fun Hub.goBack(twoPane: Boolean) {
    val from = history.value.top
    move { h -> h.back { isGone(it) || (twoPane && from.route == CHAT_ROUTE && it.tab == Tab.Sessions) } }
    findRequest.value = null
    val to = history.value.top
    if (to.route != CHAT_ROUTE) return
    val other = to.id != store.wanted
    // Where the transcript was being read.
    if (other || (to.transcript && from.route == CHAT_ROUTE)) places.back.value = to.id
    if (other) open(to.id)
}

private fun Hub.isGone(p: Place) = when (p.route) {
    CHAT_ROUTE -> liveLoaded.value && store.state.value.live.none { it.id == p.id }
    else -> isGone(p.route, codex.state.value)
}

internal fun isGone(route: String, st: CodexState): Boolean {
    val rows = when (route.substringBefore(':', "")) {
        "task" -> st.items
        "meeting" -> st.meetings
        "wiki" -> st.pages
        "job" -> st.jobs
        else -> return false
    }
    val key = route.substringAfter(':').substringBefore('#')
    return st.loaded && rows.none { it.key == key && !it.deleted }
}
