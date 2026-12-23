// The placeholder does not read all it gets yet.
@file:Suppress("UnusedParameter")

package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.EmptyState

// Screen 3: what is new since you last looked, then a row per part. Placeholder.
@Composable
internal fun RunningBody(page: BuildPage, build: EngineBuild, modifier: Modifier = Modifier) =
    Box(modifier) { EmptyState(build.title, build.now) }

@Composable
internal fun RunningBar(page: BuildPage, build: EngineBuild) = TalkBar(page)
