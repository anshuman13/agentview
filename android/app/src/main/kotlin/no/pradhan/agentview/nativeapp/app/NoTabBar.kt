package no.pradhan.agentview.nativeapp.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub

// The tab bar is away while the page that has this is open.
@Composable
fun NoTabBar(hub: Hub) {
    val hidden by hub.shell.navHidden.collectAsStateWithLifecycle()
    LaunchedEffect(hidden) { if (!hidden) hub.shell.navHidden.value = true }
    DisposableEffect(hub) { onDispose { hub.shell.navHidden.value = false } }
}
