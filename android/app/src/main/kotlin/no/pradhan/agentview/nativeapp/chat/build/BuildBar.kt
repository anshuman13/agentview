package no.pradhan.agentview.nativeapp.chat.build

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.SpawnedBuild
import no.pradhan.agentview.nativeapp.net.pollBuilds
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av

// web BuildBar.tsx: pinned under the chat header while a build this chat started is open; a tap opens the build chat.
@Composable
fun BuildBar(hub: Hub, sessionId: String?, events: List<ChatEvent>) {
    if (sessionId == null) return
    var builds by remember(sessionId) { mutableStateOf<List<SpawnedBuild>>(emptyList()) }
    val started = remember(events) { events.count { it.kind == "tool_use" && it.name == BUILD_TOOL } }
    val rows = buildRows(openBuilds(builds))
    val open = rows.isNotEmpty()
    val scope = rememberCoroutineScope()
    LaunchedEffect(sessionId, started, open) {
        pollBuilds(hub.api, sessionId, again = open) { builds = it }
    }
    if (!open) return
    // A header row folds the bar to one line, so the builds never crowd out the chat; kept per chat.
    var shown by rememberSaveable(sessionId) { mutableStateOf(true) }
    BuildBarHead(rows.size, rows.count { it.needs }, shown) { shown = !shown }
    if (shown) {
        for (b in rows) BuildBarRow(b) {
            val chat = b.chatId?.takeIf { id -> hub.store.state.value.live.any { it.id == id } }
            if (chat != null) hub.open(chat) else scope.launch { hub.openSaved(b.sessionId) }
        }
    }
    Hairline()
}

@Composable
private fun BuildBarHead(count: Int, needs: Int, shown: Boolean, onToggle: () -> Unit) {
    ListRow(
        buildsTitle(count),
        null,
        lines = 1,
        compact = true,
        state = { if (needs > 0) Badge("$needs need you", BadgeTone.Waiting) },
        trailing = { AvIcon(if (shown) "chevron-up" else "chevron-down", if (shown) "Hide builds" else "Show builds") },
        onClick = onToggle,
    )
}

@Composable
private fun BuildBarRow(b: BuildRow, onOpen: () -> Unit) {
    ListRow(
        b.title, b.meta.ifEmpty { null }, lines = 1, metaLines = 1, compact = true,
        leading = { AvIcon("tools", null, Tokens.iconSm) },
        state = { Badge(b.status, if (b.needs) BadgeTone.Waiting else BadgeTone.Quiet) },
        trailing = { AvIcon("chevron-right", tint = av.fgMuted) },
        onClick = onOpen,
    )
}
