package no.pradhan.agentview.nativeapp.app.share

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.codexProfile
import no.pradhan.agentview.nativeapp.app.hub.shareToTask
import no.pradhan.agentview.nativeapp.app.repoName
import no.pradhan.agentview.nativeapp.codex.jobs.Footnote
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.select

@Composable
fun ShareSheet(hub: Hub, item: SharedItem) {
    val sent = { hub.shared.value = null }
    Sheet(hub::dropShared, "Share", padded = false, full = false) {
        Problems(item) { f ->
            val left = item.without(f)
            if (left.empty) hub.dropShared() else hub.shared.value = left
        }
        // A task takes only words, so with a file it would lose the file.
        if (item.files.isEmpty() && !item.text.isNullOrBlank()) {
            SectionHeader("Mordin")
            Group {
                ListRow("Add as task", profileLabel(hub.codexProfile), onClick = {
                    if (hub.writes.allowed() && hub.shareToTask(item, hub.codexProfile)) {
                        hub.link.value = DeepLink(view = "assistant")
                    }
                    sent()
                })
            }
        }
        if (item.files.isNotEmpty()) {
            SectionHeader("Travel")
            Group {
                ListRow(
                    if (item.files.size == 1) "Add as receipt" else "Add ${item.files.size} receipts",
                    "Filed under the trip of its date",
                    muted = !item.ready,
                    onClick = {
                        sent()
                        hub.shareToTravel(item)
                    }.takeIf { item.ready }
                )
            }
        }
        Chats(hub, item, sent)
    }
}

// The files that cannot go, by name. Nothing is sent while one is here.
@Composable
private fun Problems(item: SharedItem, onLeave: (SharedFile) -> Unit) {
    val shown = item.files.filter { it.state != FileState.Ready }
    if (shown.isEmpty()) return
    Group {
        shown.forEachIndexed { i, f ->
            if (i > 0) Hairline()
            ListRow(
                f.name.ifEmpty { "Reading the file…" },
                f.problem,
                trailing = if (f.problem == null) {
                    null
                } else {
                    { Button("Leave it out", { onLeave(f) }, size = ButtonSize.Sm) }
                }
            )
        }
    }
}

@Composable
private fun Chats(hub: Hub, item: SharedItem, sent: () -> Unit) {
    val live by hub.store.state.select { it.live }
    val offline by hub.shell.offline.collectAsStateWithLifecycle()
    // Without the Mac, the chats this phone knows.
    val chats = if (live.isNotEmpty()) {
        live.map { Triple(it.id, it.title, repoName(it)) }
    } else {
        remember(offline) { hub.savedChats() }.map { (id, title) -> Triple(id, title, null) }
    }
    SectionHeader(if (offline) "Send when ${hub.macInUse} answers" else "Send to chat")
    if (offline) Footnote("${hub.macInUse} does not answer. This waits on the phone until it does.")
    if (chats.isEmpty()) return EmptyState("No open chats")
    Group {
        chats.forEachIndexed { i, (id, title, folder) ->
            if (i > 0) Hairline()
            ListRow(
                title.ifEmpty { "Chat" },
                folder,
                muted = !item.ready,
                onClick = { if (hub.shareToChat(id, item)) sent() }.takeIf { item.ready }
            )
        }
    }
}
