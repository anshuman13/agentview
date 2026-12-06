package no.pradhan.agentview.nativeapp.sessions

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.archiveBuild
import no.pradhan.agentview.nativeapp.chat.build.buildRows
import no.pradhan.agentview.nativeapp.net.SpawnedBuild
import no.pradhan.agentview.nativeapp.net.pollBuilds
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.RowLabel
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av

// web BuildRows.tsx: the open builds a chat started, as indented rows under its row; a tap opens the build chat.
@Composable
fun BuildRows(hub: Hub, sessionId: String?, members: List<String>?, state: ChatState?, onOpen: () -> Unit) {
    if (sessionId == null || (members.isNullOrEmpty() && state == null)) return
    var builds by remember(sessionId) { mutableStateOf<List<SpawnedBuild>>(emptyList()) }
    val scope = rememberCoroutineScope()
    var removed by remember(sessionId) { mutableIntStateOf(0) }
    LaunchedEffect(sessionId, state, removed, members?.size) {
        pollBuilds(hub.api, sessionId, again = true) { builds = it }
    }
    for (b in buildRows(builds)) {
        ListRow(
            b.title, b.meta.ifEmpty { null }, lines = 1, metaLines = 1, compact = true,
            leading = { AvIcon("tools", null, Tokens.iconSm) },
            state = {
                if (b.needs) {
                    Badge(b.status, BadgeTone.Waiting)
                } else {
                    BUILD_STATE_ICON[b.status]?.let { AvIcon(it, b.status, Tokens.iconSm, tint = av.fgMuted) }
                        ?: RowLabel(b.status)
                }
            },
            modifier = Modifier.background(av.groupCard).padding(start = Tokens.leadWidth + Tokens.sp8),
            menu = if (hub.readOnly) {
                null
            } else {
                { close ->
                    MenuItem(
                        "Delete build",
                        "trash",
                        {
                            close()
                            hub.archiveBuild(b.sessionId) { removed++ }
                        }
                    )
                }
            },
            onClick = {
                val chat = b.chatId?.takeIf { id -> hub.store.state.value.live.any { it.id == id } }
                if (chat != null) {
                    hub.open(
                        chat
                    )
                    onOpen()
                } else {
                    scope.launch { if (hub.openSaved(b.sessionId)) onOpen() }
                }
            },
        )
    }
}

// These states show as an icon; the word is its label.
private val BUILD_STATE_ICON = mapOf("Running" to "sync", "Done" to "check", "Stopped" to "debug-stop")
