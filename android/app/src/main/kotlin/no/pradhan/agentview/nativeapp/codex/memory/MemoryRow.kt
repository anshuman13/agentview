package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.Row

fun savedAtOnce(f: Row) = f.id.startsWith("said:")

fun isPinned(f: Row) = (f.long("pinned") ?: 0L) > 0

@Composable
internal fun rememberOpenChat(hub: Hub): (String) -> Unit {
    val scope = rememberCoroutineScope()
    val open: (String) -> Unit = { id ->
        scope.launch { if (hub.openSaved(id)) hub.link.value = DeepLink(view = "agents") }
    }
    return open
}
