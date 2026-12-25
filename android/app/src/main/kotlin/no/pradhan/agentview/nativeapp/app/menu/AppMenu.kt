package no.pradhan.agentview.nativeapp.app.menu

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalFocusManager
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.track
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SideDrawer
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.openWithMotion
import no.pradhan.agentview.nativeapp.ui.rememberSideDrawer

// What the button at the top left of a page does.
fun Hub.openMenu() {
    track("sheet:more")
    shell.menu.value = true
}

// The menu over the whole app, its bottom bar included. `go` opens the route of a page.
@Composable
fun AppMenu(hub: Hub, go: (String) -> Unit, content: @Composable () -> Unit) {
    val drawer = rememberSideDrawer()
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val close = { scope.launch { drawer.close() } }
    LaunchedEffect(Unit) {
        hub.shell.menu.filter { it }.collect {
            hub.shell.menu.value = false
            focus.clearFocus()
            scope.launch { drawer.openWithMotion() }
        }
    }
    // A link opens its page under the menu, so the menu goes.
    LaunchedEffect(Unit) { hub.link.filterNotNull().collect { close() } }
    SideDrawer(drawer, {
        MenuList(hub, {
            close()
            hub.voiceRequest.tryEmit(Unit)
        }) {
            close()
            go(it)
        }
    }, content = content)
    // Added a frame after the menu shows, so it comes before the handlers of the page under it, also when Android
    // rebuilds both at once, as on a theme change.
    var backCloses by remember { mutableStateOf(false) }
    LaunchedEffect(drawer.isOpen) {
        withFrameNanos { }
        backCloses = drawer.isOpen
    }
    if (backCloses) BackHandler { close() }
}

@Composable
private fun MenuList(hub: Hub, onVoice: () -> Unit, go: (String) -> Unit) {
    val deploy by hub.deploy.collectAsStateWithLifecycle()
    val hidden by hub.hiddenFeatures.collectAsStateWithLifecycle()
    val amounts by hub.portfolio.shown.collectAsStateWithLifecycle()
    val restart by hub.restart.collectAsStateWithLifecycle()
    val inset = Tokens.sp4 + Tokens.listPad
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = Tokens.sp8),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        Text("Mordin", Modifier.padding(horizontal = inset, vertical = Tokens.sp4), style = Type.title, color = av.fg)
        if (!hub.readOnly) MenuRow("Ask by voice", "mic", null, onVoice)
        shownGroups(MENU, deploy, hidden).forEach { g ->
            g.label?.let {
                Text(
                    it,
                    Modifier.padding(start = inset, top = Tokens.sp8, bottom = Tokens.sp2),
                    style = Type.label,
                    color = av.fgMuted
                )
            }
            g.pages.forEach { p ->
                val line = when (p.route) {
                    FINANCE_ROUTE -> "Amounts hidden".takeIf { !amounts }
                    SETTINGS_ROUTE -> RESTART_WAITS.takeIf { restart != null }
                    else -> null
                }
                MenuRow(p.label, p.icon, line) { go(p.route) }
            }
        }
    }
}

@Composable
private fun MenuRow(label: String, icon: String, line: String?, onClick: () -> Unit) = ListRow(
    label,
    line,
    leading = { AvIcon(icon) },
    // The icon box is as wide as the glyph, so icons, title and group names all start 24dp in.
    leadMin = Tokens.icon,
    compact = true,
    modifier = Modifier.padding(horizontal = Tokens.sp4).clip(RoundedCornerShape(Tokens.radius))
        .heightIn(min = Tokens.touch),
    onClick = onClick
)
