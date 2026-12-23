// The placeholder does not read all it gets yet.
@file:Suppress("UnusedParameter")

package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.EmptyState

// What the agent of a task, or of a step after the last one, does (Hub.taskTranscript). Placeholder.
@Composable
internal fun TaskBody(page: BuildPage, build: EngineBuild, n: Int, modifier: Modifier = Modifier) =
    Box(modifier) { EmptyState("Task $n", build.tasks.firstOrNull { it.n == n }?.summary) }

@Composable
internal fun TaskBar(page: BuildPage, build: EngineBuild, n: Int) = TalkBar(page)
