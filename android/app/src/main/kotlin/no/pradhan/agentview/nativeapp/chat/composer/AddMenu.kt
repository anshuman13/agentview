package no.pradhan.agentview.nativeapp.chat.composer

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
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
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuLabel
import no.pradhan.agentview.nativeapp.ui.MenuSeparator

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
    onConnectors: () -> Unit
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
                PermissionItems(hub, session, close)
            } else {
                AddItems(
                    session,
                    attach,
                    onTalk,
                    { hub.askSide.value = chat },
                    onConnectors,
                    { page = AddPage.Permission },
                    close
                )
            }
        }
    }
}

@Composable
private fun AddItems(
    session: SessionInfo?,
    attach: Attach,
    onTalk: (() -> Unit)?,
    onSide: () -> Unit,
    onConnectors: () -> Unit,
    onPermission: () -> Unit,
    close: () -> Unit
) {
    val item = @Composable { text: String, icon: String, value: String, go: () -> Unit ->
        MenuItem(text, icon, {
            close()
            go()
        }, value = value)
    }
    val caps = session?.capabilities
    if (caps?.attachments != false) {
        item("Camera", "device-camera", "", attach.takePhoto)
        item("Photos", "file-media", "", attach.choosePhoto)
        item("Files", "file", "", attach.chooseFile)
        MenuSeparator()
    }
    onTalk?.let { item("Talk", "unmute", "", it) }
    if (caps?.forkAt != false) {
        item("Ask on the side", "comment-discussion", "", onSide)
    }
    val connectors = composerConnectors(session?.mcp.orEmpty())
    if (connectors.isNotEmpty() && caps?.can("mcp") != false) {
        item("Connectors", "plug", "${connectors.count { it.on }} on", onConnectors)
    }
    val mode = menuModes(session?.provider, session?.permissionMode ?: "default", session?.review == true).label
    MenuItem("Permission", "shield", onPermission, value = mode)
}

@Composable
private fun PermissionItems(hub: Hub, session: SessionInfo?, close: () -> Unit) {
    val now = session?.permissionMode ?: "default"
    val review = session?.review == true
    val modes = menuModes(session?.provider, now, review)
    MenuLabel("Permission")
    modes.list.forEach { m ->
        MenuItem(m.label, "", {
            close()
            hub.pickMode(now, review, m.value)
        }, checked = m.value == modes.checked)
    }
}

internal fun Hub.pickMode(now: String, review: Boolean, picked: String) {
    val (mode, reviewOn) = modeSteps(now, review, picked)
    mode?.let { setMode(it) }
    reviewOn?.let { setReview(it) }
}

private const val SAME_TAP_MS = 300L
