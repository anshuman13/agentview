package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.ProjectMark
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.Stage
import no.pradhan.agentview.nativeapp.ui.StageMark
import no.pradhan.agentview.nativeapp.ui.StateRing
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// A row of a build: a feature or a task, with how far it is at its end.
@Composable
internal fun WorkLine(name: String, word: String?, onOpen: (() -> Unit)?, mark: @Composable (Modifier) -> Unit) = Row(
    Modifier.fillMaxWidth().heightIn(min = Tokens.rowOne)
        .then(if (onOpen == null) Modifier else Modifier.clickable(onClick = onOpen))
        .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically
) {
    Text(name, Modifier.weight(1f), style = Type.body.copy(fontWeight = FontWeight.Medium), color = av.fg)
    if (word != null) Text(word, Modifier.padding(start = Tokens.sp4), style = Type.footnote, color = av.fgMuted)
    // The word beside it says the same.
    mark(if (word == null) Modifier else Modifier.clearAndSetSemantics {})
}

@Composable
internal fun TaskLine(page: BuildPage, row: WorkRow) =
    WorkLine(row.name, row.word, { page.open(Body.Task, "${row.n}") }) { WorkMark(row.mark, it) }

@Composable
internal fun WorkMark(mark: Mark, modifier: Modifier = Modifier) = when (mark) {
    Mark.Waiting -> StateRing(RingState.Task, modifier)
    Mark.Working, Mark.Planning -> StageMark(Stage.Half, modifier)
    Mark.NeedsYou -> AvIcon("question", null, Tokens.icon, modifier.size(Tokens.icon), tint = av.needsYou)
    Mark.NotBuilt -> StageMark(Stage.Out, modifier)
    Mark.Done -> StateRing(RingState.Done, modifier)
}

private const val HALF = 50

// The hexagon of a project on the Board.
@Composable
internal fun FeatureMark(mark: Mark, modifier: Modifier = Modifier) = when (mark) {
    Mark.Waiting -> ProjectMark(Stage.Waiting, modifier)
    Mark.Working -> ProjectMark(Stage.Half, modifier, HALF)
    Mark.Planning -> ProjectMark(Stage.Half, modifier)
    Mark.NeedsYou -> ProjectMark(Stage.Asks, modifier)
    Mark.NotBuilt -> ProjectMark(Stage.Out, modifier)
    Mark.Done -> ProjectMark(Stage.Done, modifier.semantics { contentDescription = "Done" })
}
