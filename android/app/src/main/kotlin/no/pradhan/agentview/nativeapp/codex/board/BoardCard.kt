package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tile
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.codex.Row as ItemRow

val PRIORITY = listOf("None", "Low", "Medium", "High")

@Composable
private fun hueColor(hue: ProjectHue) = when (hue) {
    ProjectHue.Blue -> av.hueBlue
    ProjectHue.Violet -> av.hueViolet
    ProjectHue.Teal -> av.hueTeal
    ProjectHue.Amber -> av.hueAmber
    ProjectHue.Magenta -> av.hueMagenta
    ProjectHue.Green -> av.hueGreen
    ProjectHue.Orange -> av.hueOrange
}

// A card on the ui Tile: the title and the project. A tap opens its sheet, which has all its actions; a long press
// picks it up (the drag modifier comes from the page).
@Composable
internal fun BoardItem(
    card: ItemRow,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    lifted: Boolean = false,
) {
    Tile(onOpen, modifier, lifted = lifted, onClickLabel = "Open") {
        Text(card.title?.ifBlank { null } ?: "Untitled", style = Type.body, color = av.fg)
        projectOf(card.groupName)?.let { project ->
            Row(
                Modifier.padding(top = Tokens.sp4),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
            ) {
                Box(Modifier.size(Tokens.sp6).background(hueColor(projectHue(project)), CircleShape))
                Text(project, style = Type.meta, color = av.fgMuted)
            }
        }
    }
}
