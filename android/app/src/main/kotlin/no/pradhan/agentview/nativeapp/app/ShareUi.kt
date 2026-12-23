package no.pradhan.agentview.nativeapp.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.codexProfile
import no.pradhan.agentview.nativeapp.app.hub.shareToChat
import no.pradhan.agentview.nativeapp.app.hub.shareToTask
import no.pradhan.agentview.nativeapp.app.hub.shareToTravel
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.select

@Composable
fun ShareSheet(hub: Hub, item: SharedItem) {
    val live by hub.store.state.select { it.live }
    val done = { hub.shared.value = null }
    Sheet(done, "Share", padded = false, full = false) {
        if (!item.text.isNullOrBlank()) {
            SectionHeader("Mordin")
            Group {
                ListRow("Add as task", profileLabel(hub.codexProfile), onClick = {
                    if (hub.writes.allowed() && hub.shareToTask(item, hub.codexProfile)) {
                        hub.link.value = DeepLink(view = "assistant")
                    }
                    done()
                })
            }
        }
        if (item.images.isNotEmpty()) {
            SectionHeader("Travel")
            Group {
                ListRow(
                    if (item.images.size == 1) "Add as receipt" else "Add ${item.images.size} receipts",
                    "Filed under the trip of its date",
                    onClick = {
                        hub.shareToTravel(item)
                        done()
                    }
                )
            }
        }
        SectionHeader("Send to chat")
        if (live.isEmpty()) {
            EmptyState("No open chats")
        } else {
            Group {
                live.forEachIndexed { i, c ->
                    if (i > 0) Hairline()
                    ListRow(c.title.ifEmpty { "Chat" }, repoName(c), onClick = {
                        hub.shareToChat(c.id, item)
                        done()
                    })
                }
            }
        }
    }
}
