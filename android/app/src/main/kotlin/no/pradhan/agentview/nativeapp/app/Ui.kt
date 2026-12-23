package no.pradhan.agentview.nativeapp.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.forgetMac
import no.pradhan.agentview.nativeapp.app.hub.knownMacs
import no.pradhan.agentview.nativeapp.app.hub.macs
import no.pradhan.agentview.nativeapp.app.hub.saveOrigin
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad

// Settings, Mac: the Macs that run Mekk, and an address typed by hand behind "Other address".
@Composable
fun OriginScreen(hub: Hub, onDone: () -> Unit) {
    val origin by hub.origin.collectAsStateWithLifecycle()
    var other by remember { mutableStateOf(false) }
    val go = { url: String ->
        if (url != origin) hub.saveOrigin(url)
        onDone()
    }
    Column(Modifier.fillMaxSize().background(av.bg)) {
        PageHeader("Mac", onBack = onDone)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            MacList(hub, go, forgets = true)
            if (other) {
                OtherAddress(origin, go)
            } else {
                MoreRow("Other address", { other = true }, start = Tokens.listPad)
            }
        }
    }
}

// Opened by a long press on the Sessions tab. A Mac picked here shows its sessions.
@Composable
fun MacSheet(hub: Hub, onDismiss: () -> Unit) {
    val origin by hub.origin.collectAsStateWithLifecycle()
    Sheet(onDismiss, "Switch Mac", padded = false) {
        MacList(hub, { url ->
            onDismiss()
            if (url != origin) {
                hub.saveOrigin(url)
                hub.move { it.tap(Tab.Sessions) }
            }
        }, forgets = false)
    }
}

@Composable
private fun MacList(hub: Hub, onPick: (String) -> Unit, forgets: Boolean) {
    val origin by hub.origin.collectAsStateWithLifecycle()
    val (load, reload) = rememberLoad(origin) { hub.macs(origin) }
    var known by remember(load) { mutableStateOf(hub.knownMacs()) }
    val failed = load.error.isNotEmpty()
    macRows(known, load.data.takeIf { !failed }, origin, failed).forEach { m ->
        val forget = {
            hub.forgetMac(m.url)
            known = hub.knownMacs()
        }
        MacRow(m, { onPick(m.url) }, forget.takeIf { forgets })
    }
    if (failed) MoreRow("Look again", reload, start = Tokens.listPad)
}

// The Mac in use has a check. One that does not answer cannot be picked, only forgotten.
@Composable
private fun MacRow(mac: MacOption, onPick: () -> Unit, onForget: (() -> Unit)?) {
    val line = when {
        mac.offline -> "Offline"
        mac.running > 0 -> "${mac.running} working"
        else -> null
    }
    val check: @Composable RowScope.() -> Unit = { AvIcon("check", "In use", Tokens.icon, tint = av.fg) }
    val menu: @Composable ColumnScope.(() -> Unit) -> Unit = { close ->
        MenuItem("Forget this Mac", "trash", {
            close()
            onForget?.invoke()
        })
    }
    ListRow(
        mac.name,
        line,
        dense = true,
        muted = mac.offline,
        trailing = check.takeIf { mac.current && !mac.offline },
        menu = menu.takeIf { onForget != null && mac.offline && !mac.current },
        onClick = if (mac.offline) null else onPick
    )
}

@Composable
private fun OtherAddress(origin: String, onGo: (String) -> Unit) {
    var text by remember { mutableStateOf(origin) }
    Column(Modifier.padding(Tokens.listPad), verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
        TextField(text, { text = it }, label = "Address", singleLine = true)
        Button("Connect", { onGo(text) }, variant = ButtonVariant.Filled, fill = true)
    }
}
