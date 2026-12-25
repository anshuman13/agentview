package no.pradhan.agentview.nativeapp.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Loading

// How long a chat may take. Without a connection it is only the time the app needs to find one.
private const val SLOW_MS = 15_000L
private const val OFFLINE_MS = 3_000L

// A chat with nothing to show yet. here: the server has sent it, and only its older messages are on their way.
@Composable
internal fun ChatLoading(hub: Hub, chat: String, here: Boolean) {
    val connected by hub.connected.collectAsStateWithLifecycle()
    var tries by remember(chat) { mutableIntStateOf(0) }
    var late by remember(chat, tries) { mutableStateOf(false) }
    LaunchedEffect(chat, tries, connected, here) {
        if (here) return@LaunchedEffect
        delay(if (connected) SLOW_MS else OFFLINE_MS)
        late = true
    }
    if (here || !late) return Loading("Loading the chat\u2026")
    EmptyState("The chat could not be loaded.") {
        Button("Retry", {
            tries++
            if (connected) hub.open(chat) else hub.retry()
        })
    }
}
