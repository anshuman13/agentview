package no.pradhan.agentview.nativeapp.sessions

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.archiveBuild
import no.pradhan.agentview.nativeapp.chat.composer.shortModel
import no.pradhan.agentview.nativeapp.net.Continuation
import no.pradhan.agentview.nativeapp.net.SpawnedBuild
import no.pradhan.agentview.nativeapp.net.pollBuilds
import no.pradhan.agentview.nativeapp.net.providerIcon
import no.pradhan.agentview.nativeapp.net.providerLabel
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.StateIcon
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av

class ChatBuilds(val list: List<SpawnedBuild>, val reload: () -> Unit) {
    val state get() = foldedState(list.map { it.state })
}

// web useChatBuilds: every build a chat started (oldest first), polled while the row shows.
@Composable
fun rememberChatBuilds(hub: Hub, sessionId: String?, members: List<String>?, live: ChatState?): ChatBuilds {
    val has = sessionId != null && (!members.isNullOrEmpty() || live != null)
    var builds by remember(sessionId) { mutableStateOf<List<SpawnedBuild>>(emptyList()) }
    var removed by remember(sessionId) { mutableIntStateOf(0) }
    LaunchedEffect(has, sessionId, live, removed, members?.size) {
        if (has && sessionId != null) pollBuilds(hub.api, sessionId, again = true) { builds = it }
    }
    return ChatBuilds(if (has) builds else emptyList()) { removed++ }
}

// web BuildRows.tsx: the builds under an open chat row: a state icon, the provider icon, the title, while running
// "3 of 18", then the short model while its chat is open and the age; after each build the chats typed in after it.
@Composable
fun BuildRows(hub: Hub, builds: ChatBuilds, onOpen: () -> Unit) {
    val scope = rememberCoroutineScope()
    var deleting by remember { mutableStateOf<SpawnedBuild?>(null) }
    deleting?.let { b ->
        ConfirmDialog(
            "Delete this build?",
            "${b.title.ifBlank { "Build" }}\n\nYou can restore it from the bin for 7 days.",
            "Delete",
            { hub.archiveBuild(b.sessionId) { builds.reload() } }
        ) { deleting = null }
    }
    for (b in builds.list) {
        ListRow(
            b.title.ifBlank { "Build" }, buildFact(b.state, b.done, b.total).ifEmpty { null },
            lines = 1, metaLines = 1,
            leading = {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    StateIcon(buildState(b.state))
                    AvIcon(providerIcon(b.provider), providerLabel(b.provider), Tokens.iconSm, tint = av.fgMuted)
                }
            },
            leadMin = Tokens.sp4,
            trailing = {
                b.model?.let { Text(shortModel(it), style = rowAgeStyle(), color = av.fgMuted) }
                b.lastActive?.let { RowAge(it) }
            },
            modifier = Modifier.background(av.groupCard).padding(start = Tokens.leadWidth),
            menu = if (hub.readOnly) {
                null
            } else {
                { close ->
                    MenuItem(
                        "Delete build",
                        "trash",
                        {
                            close()
                            deleting = b
                        }
                    )
                }
            },
            onClick = { openBuild(hub, b, scope, onOpen) },
        )
        for (c in b.continuations) ContinuationRow(c, { scope.launch { if (hub.openSaved(c.sessionId)) onOpen() } })
    }
}

// Opens a build in its live chat while that is open, else from its saved session.
private fun openBuild(hub: Hub, b: SpawnedBuild, scope: CoroutineScope, onOpen: () -> Unit) {
    val chat = b.chatId?.takeIf { id -> hub.store.state.value.live.any { it.id == id } }
    if (chat != null) {
        hub.open(chat)
        onOpen()
    } else {
        scope.launch { if (hub.openSaved(b.sessionId)) onOpen() }
    }
}

// A chat typed in after its build, titled from its first message.
@Composable
fun ContinuationRow(c: Continuation, onClick: () -> Unit, modifier: Modifier = Modifier) = ListRow(
    c.title,
    lines = 1,
    leading = { StateIcon(null) },
    leadMin = Tokens.sp4,
    trailing = { RowAge(c.lastActive) },
    modifier = modifier.background(av.groupCard).padding(start = Tokens.leadWidth),
    onClick = onClick,
)

// A chat row's builds and whether its twistie shows them.
class Fold(val builds: ChatBuilds, val open: Boolean, val onTwistie: () -> Unit)
