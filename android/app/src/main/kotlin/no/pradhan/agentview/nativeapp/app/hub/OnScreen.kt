package no.pradhan.agentview.nativeapp.app.hub

import no.pradhan.agentview.nativeapp.chat.StoreState

data class OnScreen(val session: String, val unseen: Boolean)

// The chat whose transcript you can see now, once the server's messages are in it.
fun onScreen(s: StoreState): OnScreen? {
    val chat = s.live.firstOrNull { it.id == s.shownId }?.takeIf { s.settled }
    return chat?.sessionId?.let { OnScreen(it, chat.unseen) }
}

// A chat is reported when it comes on screen and when a turn of it ends there.
fun reportsSeen(before: OnScreen?, now: OnScreen?) = now != null && (now.unseen || now.session != before?.session)
