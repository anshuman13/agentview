// The placeholder does not read all it gets yet.
@file:Suppress("UnusedParameter")

package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.ui.EmptyState

// Screen 1: the parts, one picture per slide, and your choices under them. Placeholder.
@Composable
internal fun PlanBody(page: BuildPage, plan: BuildPlan, modifier: Modifier = Modifier) =
    Box(modifier) { EmptyState(plan.title, plan.goal) }

@Composable
internal fun PlanBar(page: BuildPage, plan: BuildPlan) = TalkBar(page, "Change something")
