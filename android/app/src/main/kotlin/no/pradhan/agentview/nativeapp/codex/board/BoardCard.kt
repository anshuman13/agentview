package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import no.pradhan.agentview.nativeapp.ui.ROW_TITLE_LINES
import no.pradhan.agentview.nativeapp.ui.Stage
import no.pradhan.agentview.nativeapp.ui.StageMark
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.codex.Row as ItemRow

val PRIORITY = listOf("None", "Low", "Medium", "High")

// The mark and the title of a row start here.
private val MARK_W = Tokens.touch + Tokens.sp2

internal val Column.stage get() = when (this) {
    Column.Unrefined -> Stage.Loose
    Column.Backlog -> Stage.Waiting
    Column.InProgress -> Stage.Half
    Column.Done -> Stage.Done
}

@Composable
internal fun projectColor(project: String) = when (projectHue(project)) {
    ProjectHue.Blue -> av.hueBlue
    ProjectHue.Violet -> av.hueViolet
    ProjectHue.Teal -> av.hueTeal
    ProjectHue.Amber -> av.hueAmber
    ProjectHue.Magenta -> av.hueMagenta
    ProjectHue.Green -> av.hueGreen
    ProjectHue.Orange -> av.hueOrange
}

@Composable
private fun ProjectLine(project: String) = Row(
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    Box(Modifier.size(Tokens.dot).background(projectColor(project), CircleShape))
    Text(project, style = Type.meta, color = av.fgMuted)
}

// A task on the Board: its status mark, title and project. The mark opens the statuses, the rest the task. onMove is
// null when nothing may change.
@Composable
internal fun BoardRow(
    card: ItemRow,
    column: Column,
    showProject: Boolean,
    onMove: (() -> Unit)?,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(modifier.fillMaxWidth().height(IntrinsicSize.Min).heightIn(min = Tokens.touch)) {
        val move = if (onMove == null) {
            Modifier
        } else {
            Modifier.clickable(role = Role.Button, onClickLabel = "Change status", onClick = onMove)
        }
        // The mark sits level with the first line of the title, also with large text.
        val line = with(LocalDensity.current) { Type.body.lineHeight.toDp() }
        Box(move.width(MARK_W).fillMaxHeight().padding(top = Tokens.sp6), contentAlignment = Alignment.TopCenter) {
            Box(Modifier.height(line), contentAlignment = Alignment.Center) {
                StageMark(column.stage, desc = column.label)
            }
        }
        Column(
            Modifier.weight(1f).clickable(role = Role.Button, onClickLabel = "Open", onClick = onOpen)
                .padding(top = Tokens.sp6, end = Tokens.listPad, bottom = Tokens.sp6),
            verticalArrangement = Arrangement.spacedBy(Tokens.gapXs)
        ) {
            Text(
                card.title?.ifBlank { null } ?: "Untitled",
                style = Type.body,
                color = av.fg,
                maxLines = ROW_TITLE_LINES,
                overflow = TextOverflow.Ellipsis
            )
            if (showProject) projectOf(card.groupName)?.let { ProjectLine(it) }
        }
    }
}
