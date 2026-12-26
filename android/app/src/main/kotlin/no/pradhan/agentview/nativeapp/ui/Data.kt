package no.pradhan.agentview.nativeapp.ui

import io.github.anshuman13.tilework.ColumnAlign
import io.github.anshuman13.tilework.ProgressTone
import io.github.anshuman13.tilework.StatTone
import io.github.anshuman13.tilework.TabItem
import io.github.anshuman13.tilework.color

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import no.pradhan.agentview.nativeapp.ui.colors.AvColors
import androidx.compose.material3.Text as M3Text

// The views of a page as pills, all in sight: with large text they go on to a second line.
@Composable
fun PillTabs(items: List<TabItem>, selected: String?, onSelect: (String) -> Unit, modifier: Modifier = Modifier) =
    FlowRow(
        modifier.fillMaxWidth().selectableGroup().padding(horizontal = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) { for (t in items) Pill(t.label, t.id == selected) { onSelect(t.id) } }

@Composable
private fun Pill(label: String, on: Boolean, onClick: () -> Unit) = Box(
    Modifier.heightIn(min = Tokens.touch).clip(CircleShape).selectable(on, role = Role.Tab, onClick = onClick),
    contentAlignment = Alignment.Center
) {
    Box(
        Modifier.heightIn(min = Tokens.controlSm + Tokens.sp2).clip(CircleShape)
            .background(if (on) av.selected else Color.Transparent).padding(horizontal = Tokens.sp6),
        contentAlignment = Alignment.Center
    ) {
        M3Text(
            label,
            style = if (on) Type.callout else Type.subheadline,
            color = if (on) av.fgStrong else av.fgMuted,
            maxLines = 1
        )
    }
}

fun StatTone.color(c: AvColors) = when (this) {
    StatTone.Gain -> c.gain
    StatTone.Loss -> c.loss
    StatTone.Flat, StatTone.None -> c.fgMuted
}
