package no.pradhan.agentview.nativeapp.chat.composer

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.setMode
import no.pradhan.agentview.nativeapp.app.hub.setReview
import no.pradhan.agentview.nativeapp.chat.can
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.menuModes
import no.pradhan.agentview.nativeapp.net.modeSteps
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.Menu
import no.pradhan.agentview.nativeapp.ui.MenuEntries
import io.github.anshuman13.tilework.MenuEntry
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.MenuLabel

private enum class AddPage { Add, Permission }

// The + of the composer: a menu over the box that leaves the keyboard open.
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun AddMenu(
    hub: Hub,
    chat: String,
    session: SessionInfo?,
    attach: Attach,
    onTalk: (() -> Unit)?,
    onSheet: (Picker) -> Unit
) {
    var page by remember { mutableStateOf<AddPage?>(null) }
    var closedAt by remember { mutableLongStateOf(0L) }
    val close = {
        page = null
        closedAt = SystemClock.uptimeMillis()
    }
    val ime = WindowInsets.isImeVisible
    LaunchedEffect(ime) { if (!ime) page = null }
    BackHandler(page != null) { close() }
    Box {
        // A tap on + while the menu is open closes it as a tap outside first.
        IconBtn("add", "Add", { if (SystemClock.uptimeMillis() - closedAt > SAME_TAP_MS) page = AddPage.Add })
        Menu(page != null, close, keepKeyboard = true) {
            if (page == AddPage.Permission) {
                PermissionItems(hub, session, { onSheet(Picker.More) }, close)
            } else {
                AddItems(
                    session,
                    attach,
                    onTalk,
                    { hub.askSide.value = chat },
                    { onSheet(Picker.Connectors) },
                    { page = AddPage.Permission },
                    close
                )
            }
        }
    }
}

@Composable
private fun ColumnScope.AddItems(
    session: SessionInfo?,
    attach: Attach,
    onTalk: (() -> Unit)?,
    onSide: () -> Unit,
    onConnectors: () -> Unit,
    onPermission: () -> Unit,
    close: () -> Unit
) {
    val caps = session?.capabilities
    val connectors = composerConnectors(session?.mcp.orEmpty())
    val mode = menuModes(session?.provider, session?.permissionMode ?: "default", session?.review == true).label
    val files = listOf(
        MenuEntry("Camera", "device-camera", onClick = attach.takePhoto),
        MenuEntry("Photos", "file-media", onClick = attach.choosePhoto),
        MenuEntry("Files", "file", onClick = attach.chooseFile)
    )
    val rest = listOfNotNull(
        MenuEntry("Permission", "shield", value = mode, stays = true, onClick = onPermission),
        onTalk?.let { MenuEntry("Talk", "unmute", onClick = it) },
        MenuEntry("Ask on the side", "comment-discussion", onClick = onSide).takeIf { caps?.forkAt != false },
        MenuEntry("Connectors", "plug", value = "${connectors.count { it.on }} on", onClick = onConnectors)
            .takeIf { connectors.isNotEmpty() && caps?.can("mcp") != false }
    )
    MenuEntries((if (caps?.attachments != false) files else emptyList()) + rest, close)
}

@Composable
private fun PermissionItems(hub: Hub, session: SessionInfo?, onMore: () -> Unit, close: () -> Unit) {
    val modes = menuModes(session?.provider, session?.permissionMode ?: "default", session?.review == true)
    MenuLabel("Permission")
    modes.list.forEach { m ->
        MenuItem(m.label, "", {
            close()
            hub.pickMode(session, m.value)
        }, checked = m.value == modes.checked)
    }
    MenuItem("More", "settings-gear", {
        close()
        onMore()
    })
}

// The review first, so nothing changes without it.
internal fun Hub.pickMode(session: SessionInfo?, picked: String) {
    val (mode, review) = modeSteps(session?.permissionMode ?: "default", session?.review == true, picked)
    review?.let { setReview(it) }
    mode?.let { setMode(it) }
}

private const val SAME_TAP_MS = 300L
