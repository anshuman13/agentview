package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.CHANGE
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.Tokens

// The page of a build with several features: what it asks you first, then a row per feature, which opens it.
@Composable
internal fun RunningBody(page: BuildPage, build: EngineBuild, modifier: Modifier = Modifier) {
    val asks = rememberAsks(page, build)
    val at = remember(asks) { asks.mapNotNull { it.n }.toSet() }
    val features = remember(build, at) { featureRows(build, at) }
    val rest = remember(build, at) { buildRows(build, at) }
    val goal = page.plan?.takeIf { it.slug == build.plan }?.goal.orEmpty()
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = Tokens.sp12)) {
        if (goal.isNotEmpty()) item(key = "goal") { Box(Modifier.padding(bottom = Tokens.sp6)) { PageText(goal) } }
        item(key = "asks") { QuestionPanel(page, build, asks, from = true) }
        item(key = "problem") { ProblemPanel(page, build, build.problems, from = true) }
        items(features, key = { "feature-${it.id}" }) { row ->
            WorkLine(row.name, row.word, { page.open(Body.Part, row.id) }) { FeatureMark(row.mark, it) }
        }
        items(rest, key = { "row-${it.n}" }) { TaskLine(page, it) }
    }
}

@Composable
internal fun RunningBar(page: BuildPage, build: EngineBuild) {
    val tried = remember(build) { triedOf(build, null) }
    TalkBar(page, CHANGE) { if (tried != null) OpenIt(tried) }
}
