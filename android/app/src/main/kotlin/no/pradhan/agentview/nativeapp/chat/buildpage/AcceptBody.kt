// The placeholder does not read all it gets yet.
@file:Suppress("UnusedParameter")

package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.EmptyState

// Screen 8: one built screen against its drawing, with Send back and Good. Placeholder.
@Composable
internal fun AcceptBody(page: BuildPage, build: EngineBuild, screen: BuildScreen, modifier: Modifier = Modifier) =
    Box(modifier) { EmptyState(screen.name, screen.why) }

@Composable
internal fun AcceptBar(page: BuildPage, build: EngineBuild, screen: BuildScreen) = TalkBar(page)
