package no.pradhan.agentview.nativeapp.sessions

import androidx.compose.runtime.Composable
import no.pradhan.agentview.nativeapp.app.hub.archive
import no.pradhan.agentview.nativeapp.app.hub.pin
import no.pradhan.agentview.nativeapp.app.hub.setMuted
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.UNTITLED

// What can be done with a chat from its row. The words, their order and when one is off are the same on the Mac
// (`sidebar/rules.rs`) and in shared/fixtures/chat-menu.json.
enum class ChatAct(val label: String, val icon: String) {
    Rename("Rename", "edit"),
    Pin("Pin", "pinned"),
    Unpin("Unpin", "pinned"),
    Mute("Mute", "bell-slash"),
    Unmute("Unmute", "bell"),
    Archive("Archive", "archive")
}

fun chatMenu(pinned: Boolean, muted: Boolean) = listOf(
    ChatAct.Rename,
    if (pinned) ChatAct.Unpin else ChatAct.Pin,
    if (muted) ChatAct.Unmute else ChatAct.Mute,
    ChatAct.Archive
)

fun ChatAct.works(busy: Boolean, build: Boolean) = when (this) {
    ChatAct.Archive -> !busy
    ChatAct.Pin, ChatAct.Unpin -> !build
    else -> true
}

// The menu of a held row.
@Composable
internal fun ChatMenuSheet(rows: SessionRows, e: SessionEntry, id: String) {
    val hub = rows.hub
    val muted = rows.muted(e)
    Sheet(rows.dialogs::close, e.chat.title.ifBlank { UNTITLED }, full = false) {
        for (act in chatMenu(e.pinned, muted)) {
            val run = {
                rows.dialogs.close()
                when (act) {
                    ChatAct.Rename ->
                        rows.dialogs.shown = SessionDialog.Rename(id, e.row?.title?.ifBlank { null } ?: e.chat.title)
                    ChatAct.Pin, ChatAct.Unpin -> hub.pin(id, !e.pinned)
                    ChatAct.Mute, ChatAct.Unmute -> hub.setMuted(id, !muted)
                    ChatAct.Archive -> hub.archive(id, e.build)
                }
            }
            MenuItem(act.label, act.icon, run, enabled = act.works(e.busy, e.build))
        }
    }
}
