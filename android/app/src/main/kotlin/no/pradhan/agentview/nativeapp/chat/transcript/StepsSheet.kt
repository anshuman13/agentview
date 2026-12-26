package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.AnnotatedString
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.keepScrollInside
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatView
import no.pradhan.agentview.nativeapp.chat.agents.Agent
import no.pradhan.agentview.nativeapp.chat.old.FoundIn
import no.pradhan.agentview.nativeapp.chat.old.FoundMessage
import no.pradhan.agentview.nativeapp.chat.sheetHeight
import no.pradhan.agentview.nativeapp.chat.work.StepOutputs
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.select

// The steps behind one quiet line of the chat, as a page over the chat, which stays where it was. A step opens in place
// to its input and output.
@Composable
internal fun StepsPage(
    hub: Hub,
    id: String,
    cwd: String,
    found: FoundMessage?,
    onOpenAgent: (String) -> Unit,
    onBack: () -> Unit
) {
    val view by hub.transcript.view.collectAsStateWithLifecycle()
    val fold = remember(view.folds, id) { foldOf(view.folds, id) }
    val running by hub.store.state.select { it.session?.running ?: false }
    val turn = StepsOf(running && fold?.last == true, cwd, StepOutputs(hub.outputs), null, onOpenAgent)
    BackHandler(onBack = onBack)
    // The pointer input keeps a tap from the chat under it.
    Column(Modifier.fillMaxSize().background(palette.bg).pointerInput(Unit) {}) {
        PageHeader("Steps", onBack = onBack)
        FoldSteps(hub, fold, turn, found, Modifier.weight(1f))
    }
}

// The same in a sheet, for the transcript of a build's task.
@Composable
internal fun FoldSheet(
    hub: Hub,
    fold: FoldRow.Fold?,
    turn: StepsOf,
    onDismiss: () -> Unit
) = Sheet(onDismiss, "Steps", padded = false, full = false) {
    FoldSteps(hub, fold, turn, null, Modifier.heightIn(max = sheetHeight()).keepScrollInside())
}

@Composable
private fun ColumnScope.FoldSteps(
    hub: Hub,
    fold: FoldRow.Fold?,
    turn: StepsOf,
    found: FoundMessage?,
    modifier: Modifier = Modifier
) {
    val rows = remember(fold?.hidden, turn.live) { sheetRows(fold?.hidden.orEmpty(), turn.live) }
    val open = foldOpen(hub.chatView(), "step")
    if (fold == null || rows.isEmpty()) {
        return EmptyState("No steps", hint = "This turn is not in the loaded chat", icon = "list-tree")
    }
    // A run of the last turn has no time of its own.
    val time = if (fold.last) "" else duration(fold.work.ms)
    Text(
        listOf(fold.words.text, time).filter { it.isNotEmpty() }.joinToString(" \u00b7 "),
        Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.listPad, bottom = Tokens.sp4),
        style = Type.footnote,
        color = palette.fgMuted
    )
    val list = rememberLazyListState()
    LaunchedEffect(found) {
        rows.indexOfFirst { it.key == found?.id }.takeIf { it >= 0 }?.let { list.scrollToItem(it) }
    }
    LazyColumn(modifier.fillMaxWidth(), list) {
        items(rows, key = { it.key }) { r ->
            Box(Modifier.padding(horizontal = Tokens.listPad)) {
                when (r) {
                    is SheetRow.Say -> FoundIn(found, r.key) {
                        Markdown(r.it.text, Modifier.padding(vertical = Tokens.sp4), reading = true)
                    }
                    is SheetRow.Steps -> SheetSteps(hub, r, turn, open)
                }
            }
        }
    }
}

// What the steps share. agents: those of a transcript that is not the chat's.
internal class StepsOf(
    val live: Boolean,
    val cwd: String,
    val outputs: StepOutputs,
    val agents: List<Agent>?,
    val onOpenAgent: (String) -> Unit
)

@Composable
private fun SheetSteps(hub: Hub, r: SheetRow.Steps, turn: StepsOf, open: Boolean) {
    when (r.row) {
        is TimelineRow.Agents ->
            TurnAgents(hub, r.items.filterIsInstance<Item.Agent>(), turn.onOpenAgent, turn.agents)
        is TimelineRow.Explored -> RailLine(
            "tl:${r.key}",
            StepState.Done,
            AnnotatedString(r.row.label),
            startOpen = open
        ) { Column { r.items.forEach { TurnStep(it, turn.live, turn.cwd, turn.outputs) } } }
        is TimelineRow.Step -> r.items.firstOrNull()?.let { TurnStep(it, turn.live, turn.cwd, turn.outputs, open) }
    }
}
