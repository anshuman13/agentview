// The placeholder does not read all it gets yet.
@file:Suppress("UnusedParameter")

package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.net.BuildEnd
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.EmptyState

// Screen 9: what is left for you, what you have now and what was not checked. Placeholder.
@Composable
internal fun ResultBody(page: BuildPage, build: EngineBuild, end: BuildEnd, modifier: Modifier = Modifier) =
    Box(modifier) { EmptyState(build.title, end.checked) }

@Composable
internal fun ResultBar(page: BuildPage, build: EngineBuild) = TalkBar(page)
