package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.ErrorState
import io.github.anshuman13.tilework.Loading
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.TimelineRow
import io.github.anshuman13.tilework.keepScrollInside
import no.pradhan.agentview.nativeapp.app.hub.buildHistory
import no.pradhan.agentview.nativeapp.chat.sheetHeight
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.thread.sameDay
import no.pradhan.agentview.nativeapp.codex.weekdayDate
import no.pradhan.agentview.nativeapp.net.BuildDecision
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.rememberLoad

// What the engine did and why, newest first. A line about a task opens it.
@Composable
internal fun HistorySheet(page: BuildPage, build: EngineBuild, onDismiss: () -> Unit) =
    Sheet(onDismiss, "History", padded = false, full = false) {
        val (load, reload) = rememberLoad(page.chat, build) { page.hub.buildHistory(page.chat, build.id).asReversed() }
        // The last lines stay while a changed build loads them again.
        var lines by remember(build.id) { mutableStateOf<List<BuildDecision>?>(null) }
        LaunchedEffect(load) { load.data?.let { lines = it } }
        val shown = lines
        when {
            !shown.isNullOrEmpty() -> Lines(shown, { workOf(build, it) != null }) { n ->
                onDismiss()
                page.open(Body.Task, n.toString())
            }
            load.error.isNotEmpty() -> ErrorState(
                "Could not load the history",
                small = false,
                raw = load.error,
                onRetry = reload
            )
            load.busy || shown == null -> Loading("Loading the history")
            else -> EmptyState("Nothing has happened yet")
        }
    }

@Composable
private fun Lines(lines: List<BuildDecision>, opens: (Int) -> Boolean, onTask: (Int) -> Unit) {
    val now = System.currentTimeMillis()
    LazyColumn(Modifier.fillMaxWidth().heightIn(max = sheetHeight()).keepScrollInside()) {
        itemsIndexed(lines) { i, line ->
            Column {
                if (!sameDay(line.at, lines.getOrNull(i - 1)?.at ?: now)) SectionHeader(weekdayDate(line.at))
                TimelineRow(
                    clock(line.at),
                    line.did,
                    meta = line.why.ifEmpty { null },
                    last = i == lines.lastIndex,
                    onClick = line.task?.takeIf(opens)?.let { n -> { onTask(n) } }
                )
            }
        }
    }
}
