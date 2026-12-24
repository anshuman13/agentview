package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.chat.buildpage.night.Cards
import no.pradhan.agentview.nativeapp.chat.buildpage.night.NightLine
import no.pradhan.agentview.nativeapp.chat.buildpage.night.Waiting
import no.pradhan.agentview.nativeapp.chat.buildpage.night.isNight
import no.pradhan.agentview.nativeapp.chat.buildpage.night.missingNow
import no.pradhan.agentview.nativeapp.chat.buildpage.night.nightRows
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.CHANGE
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.Tokens

// The page of a build with several features: what it asks you first, then a row per feature, which opens it.
@Composable
internal fun RunningBody(page: BuildPage, build: EngineBuild, modifier: Modifier = Modifier) {
    val asks = rememberAsks(page, build)
    val now = System.currentTimeMillis()
    val at = remember(asks) { asks.mapNotNull { it.n }.toSet() }
    val features = remember(build, at) { featureRows(build, at) }
    val rest = remember(build, at) { buildRows(build, at) }
    val goal = page.plan?.takeIf { it.slug == build.plan }?.goal.orEmpty()
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = Tokens.sp12)) {
        if (goal.isNotEmpty()) item(key = "goal") { Box(Modifier.padding(bottom = Tokens.sp6)) { PageText(goal) } }
        item(key = "line") { NightLine(build, now) }
        // At night nothing asks for you here. The page of a feature still has its question.
        if (!isNight(build, now)) item(key = "cards") { Cards(page, build, waitingIn(build, asks, now), from = true) }
        items(features, key = { "feature-${it.id}" }) { row ->
            WorkLine(row.name, row.word, { page.open(Body.Part, row.id) }) { FeatureMark(row.mark, it) }
        }
        items(rest, key = { "row-${it.n}" }) { TaskLine(page, it) }
        nightRows(page, build, at)
    }
}

private fun waitingIn(b: EngineBuild, asks: List<Question>, now: Long): Waiting {
    val asked = asks.mapNotNull { q -> q.n?.let { featureOf(b, it) }?.id }.toSet()
    return Waiting(asks, missingNow(b, asked, now), b.problems)
}

@Composable
internal fun RunningBar(page: BuildPage, build: EngineBuild) {
    val asks = rememberAsks(page, build)
    // The result comes after what waits for you.
    val tried = remember(build, asks) {
        triedOf(build, null)?.takeIf { waitingIn(build, asks, System.currentTimeMillis()).count == build.problems.size }
    }
    TalkBar(page, CHANGE) { if (tried != null) OpenIt(tried) }
}
