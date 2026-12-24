package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The page of a feature's review: the tests, then each screen, which opens the task that made it.
@Composable
internal fun ReviewBody(page: BuildPage, build: EngineBuild, part: BuildPart, modifier: Modifier = Modifier) {
    val steps = remember(build, part) { stepsOf(build, part) }
    val asks = rememberAsks(page, build).filter { q -> steps.any { it.n == q.n } }
    val tests = remember(build, part, asks) { testRow(build, part, asks.mapNotNull { it.n }.toSet()) }
    val screens = remember(build, part) { screenRows(build, part) }
    val problem = steps.lastOrNull()?.problem
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = Tokens.sp12)) {
        item(key = "name") { PageText("Review", Type.title, av.fgStrong) }
        item(key = "text") { PageText(reviewText(build, part)) }
        if (problem != null) item(key = "problem") { PageText(problem) }
        item(key = "asks") { QuestionPanel(page, build, asks) }
        if (tests != null) item(key = "tests") { Line(page, tests) }
        if (tests != null && screens.isNotEmpty()) item(key = "gap") { Spacer(Modifier.height(Tokens.sp10)) }
        items(screens) { Line(page, it) }
    }
}

@Composable
private fun Line(page: BuildPage, row: ReviewRow) =
    WorkLine(row.name, row.word, row.task?.let { n -> { page.open(Body.Task, "$n") } }) { WorkMark(row.mark, it) }
