package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.runControl
import no.pradhan.agentview.nativeapp.app.hub.showDesign
import no.pradhan.agentview.nativeapp.net.ChatRun

// Tasks and transcript as two icons in one pill. Each is as wide as a finger, the pill is a little lower.
@Composable
internal fun ViewSwitch(view: BuildView, onView: (BuildView) -> Unit) = Box(contentAlignment = Alignment.Center) {
    Box(
        Modifier.width(Tokens.touch * 2).height(Tokens.buttonMd).clip(CircleShape).background(palette.groupCard)
            .border(Tokens.hairline, palette.borderCard, CircleShape)
    )
    Row(Modifier.selectableGroup()) {
        ViewIcon("checklist", "Tasks", view == BuildView.Tasks) { onView(BuildView.Tasks) }
        ViewIcon("comment", "Transcript", view == BuildView.Transcript) { onView(BuildView.Transcript) }
    }
}

@Composable
private fun ViewIcon(icon: String, label: String, on: Boolean, onClick: () -> Unit) = Box(
    Modifier.size(Tokens.touch).clip(CircleShape).selectable(on, role = Role.Tab, onClick = onClick),
    contentAlignment = Alignment.Center
) {
    Box(
        Modifier.size(Tokens.controlMd).clip(CircleShape).background(if (on) palette.selected else Color.Transparent),
        contentAlignment = Alignment.Center
    ) { TileworkIcon(icon, label, Tokens.icon, tint = if (on) palette.fg else palette.fgMuted) }
}

@Composable
internal fun BuildPageItems(hub: Hub, run: ChatRun, close: () -> Unit) {
    val menu = buildMenu(run)
    if (menu.spec) {
        MenuItem("Spec", "file", {
            close()
            hub.openSpec(run, run.chatId)
        })
    }
    if (menu.design) {
        MenuItem("Design", "paintcan", {
            close()
            hub.showDesign(run.chatId)
        })
    }
}

@Composable
internal fun BuildRunItems(hub: Hub, run: ChatRun, close: () -> Unit) {
    val menu = buildMenu(run)
    if (menu.pause) {
        MenuItem("Pause after this task", "debug-pause", {
            close()
            hub.runControl(run, "pause")
        }, enabled = !hub.readOnly)
    }
    if (menu.goOn != null) {
        MenuItem(menu.goOn, "debug-continue", {
            close()
            hub.runControl(run, "resume")
        }, enabled = !hub.readOnly)
    }
    if (menu.stop) {
        MenuItem("Stop build", "debug-stop", {
            close()
            hub.runControl(run, "stop")
        }, danger = true, enabled = !hub.readOnly)
    }
}
