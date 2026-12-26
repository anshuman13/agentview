package no.pradhan.agentview.nativeapp.chat.allwork

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import io.github.anshuman13.tilework.Loading
import io.github.anshuman13.tilework.PageHeader
import no.pradhan.agentview.nativeapp.app.Place
import no.pradhan.agentview.nativeapp.app.SAVED_ROUTE
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatPlace
import no.pradhan.agentview.nativeapp.app.hub.go
import no.pradhan.agentview.nativeapp.net.openSessionCmd

// Opens a side chat or build of `chat` that is not open on the server.
internal fun Hub.openSavedChat(chat: String, session: String) = go(Place(SAVED_ROUTE, session, chat))

// Puts the chat in place of the page that waits for it. False when it did not open.
private suspend fun Hub.bringBack(session: String): Boolean {
    val from = store.wanted
    var answered = false
    try {
        val opened = openLive(session) || (!readOnly && startChat(openSessionCmd(session)).first != null)
        answered = true
        if (opened) move { it.without(SAVED_ROUTE).go(chatPlace(store.wanted)) }
        return opened
    } finally {
        // You went back before it was here.
        if (!answered) {
            store.cancelSwitch()
            if (from.isNotEmpty()) open(from)
        }
    }
}

@Composable
internal fun SavedChatPage(hub: Hub, chat: String, session: String, onBack: () -> Unit) {
    BackHandler(onBack = onBack)
    var tries by remember(session) { mutableIntStateOf(0) }
    var failed by remember(session) { mutableStateOf(false) }
    LaunchedEffect(session, tries) { failed = !hub.bringBack(session) }
    Column(Modifier.fillMaxSize()) {
        PageHeader(hub.allWork.row(chat, session)?.title.orEmpty(), onBack = onBack)
        if (failed) {
            Missing("This chat could not be loaded.") {
                failed = false
                tries++
            }
        } else {
            Loading("Loading\u2026", small = false)
        }
    }
}
