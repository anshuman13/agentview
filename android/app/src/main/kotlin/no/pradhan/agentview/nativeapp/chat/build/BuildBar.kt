package no.pradhan.agentview.nativeapp.chat.build

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.SpawnedBuild
import no.pradhan.agentview.nativeapp.net.pollBuilds
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av

// web BuildBar.tsx: pinned under the chat header while a build this chat started is open; a tap opens the build chat,
// Open spec its spec in the file panel.
@Composable
fun BuildBar(
    hub: Hub,
    sessionId: String?,
    events: List<ChatEvent>,
    openSpec: (String) -> Unit,
    modifier: Modifier = Modifier
) {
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
    Column(modifier) {
        BuildRows(hub, rows, openSpec, scope)
    }
}

@Composable
private fun BuildRows(hub: Hub, rows: List<BuildRow>, openSpec: (String) -> Unit, scope: CoroutineScope) {
    for (b in rows) {
        ListRow(
            b.title,
            b.meta.ifEmpty { null },
            oneLine = true,
            compact = true,
            leading = { AvIcon("tools", null, Tokens.iconSm) },
            state = { Badge(b.status, if (b.needs) BadgeTone.Waiting else BadgeTone.Quiet) },
            trailing = {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    b.spec?.let { spec ->
                        Button("Open spec", { openSpec(spec) }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
                    }
                    AvIcon("chevron-right", tint = av.fgMuted)
                }
            },
            onClick = {
                val chat = b.chatId?.takeIf { id -> hub.store.state.value.live.any { it.id == id } }
                if (chat != null) hub.open(chat) else scope.launch { hub.openSaved(b.sessionId) }
            },
        )
    }
    Hairline()
}
