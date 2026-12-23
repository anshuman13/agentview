// The placeholder does not read all it gets yet.
@file:Suppress("UnusedParameter")

package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.PlanPart
import no.pradhan.agentview.nativeapp.ui.EmptyState

// Screen 2: a part of the plan, with a spot to point at on its drawing. Placeholder.
@Composable
internal fun PlanPartBody(page: BuildPage, plan: BuildPlan, part: PlanPart, modifier: Modifier = Modifier) =
    Box(modifier) { EmptyState(part.name, part.notice) }

@Composable
internal fun PlanPartBar(page: BuildPage, plan: BuildPlan, part: PlanPart) = TalkBar(page, "What should change?")

// Screen 4: a part of the build, with what works now and its tasks. Placeholder.
@Composable
internal fun BuildPartBody(page: BuildPage, build: EngineBuild, part: BuildPart, modifier: Modifier = Modifier) =
    Box(modifier) { EmptyState(part.name, part.works.joinToString("\n")) }

@Composable
internal fun BuildPartBar(page: BuildPage, build: EngineBuild, part: BuildPart) =
    TalkBar(page, "Message about this part")
