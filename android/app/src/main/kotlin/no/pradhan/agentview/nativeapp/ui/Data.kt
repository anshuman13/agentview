package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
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
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.material3.Text as M3Text

// Tabs, Table, Avatar, Progress and Spinner: the web ui/Data.tsx twins (docs/design-system.md).

data class TabItem(val id: String, val label: String)

// Line tabs: muted labels over a hairline, the picked one in fg with a 2dp accent underline; scrolls sideways.
@Composable
fun Tabs(items: List<TabItem>, selected: String?, onSelect: (String) -> Unit, modifier: Modifier = Modifier) {
    val c = av
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier.horizontalScroll(rememberScrollState()).selectableGroup().padding(horizontal = Tokens.listPad),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp8)
        ) {
            for (t in items) {
                val on = t.id == selected
                Column(
                    Modifier.width(
                        IntrinsicSize.Max
                    ).heightIn(min = Tokens.touch).selectable(on, role = Role.Tab, onClick = { onSelect(t.id) }),
                    verticalArrangement = Arrangement.Bottom,
                ) {
                    Box(
                        Modifier.weight(1f, fill = false).padding(vertical = Tokens.sp6),
                        contentAlignment = Alignment.Center
                    ) {
                        M3Text(t.label, style = Type.subheadline, color = if (on) c.fg else c.fgMuted, maxLines = 1)
                    }
                    Box(
                        Modifier.fillMaxWidth().height(
                            Tokens.sp1
                        ).clip(CircleShape).background(if (on) c.accentFill else c.bg.copy(alpha = 0f))
                    )
                }
            }
        }
        HorizontalDivider(thickness = Tokens.hairline, color = c.border)
    }
}

enum class ColumnAlign { Start, End, Center }
data class TableColumn(val header: String, val weight: Float = 1f, val align: ColumnAlign = ColumnAlign.Start)

private fun ColumnAlign.text() = when (this) { ColumnAlign.Start -> TextAlign.Start
    ColumnAlign.End -> TextAlign.End
    ColumnAlign.Center -> TextAlign.Center }

// Rows of cells with hairlines only: the header semibold with no fill, none after the last row.
@Composable
fun Table(columns: List<TableColumn>, rows: List<List<String>>, modifier: Modifier = Modifier, empty: String? = null) {
    val c = av

    @Composable
    fun Line(cells: List<String>, header: Boolean) = Row(
        Modifier.fillMaxWidth().padding(vertical = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
    ) {
        columns.forEachIndexed { i, col ->
            M3Text(
                cells.getOrElse(i) { "" },
                Modifier.weight(col.weight),
                style = if (header) Type.subheadline.copy(fontWeight = FontWeight.SemiBold) else Type.subheadline,
                color = c.fg,
                textAlign = col.align.text(),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
    Column(modifier.fillMaxWidth()) {
        Line(columns.map { it.header }, header = true)
        HorizontalDivider(thickness = Tokens.hairline, color = c.border)
        if (rows.isEmpty() && empty != null) {
            M3Text(
                empty,
                Modifier.fillMaxWidth().padding(vertical = Tokens.sp6),
                style = Type.subheadline,
                color = c.fgMuted,
                textAlign = TextAlign.Center
            )
        }
        rows.forEachIndexed { i, r ->
            Line(r, header = false)
            if (i < rows.lastIndex) HorizontalDivider(thickness = Tokens.hairline, color = c.border)
        }
    }
}

enum class AvatarSize(val dp: Dp) { Sm(Tokens.avatarSm), Md(Tokens.avatarMd), Lg(Tokens.avatarLg) }

// Up to two initials, like the web initials().
fun initials(name: String): String {
    val words = name.trim().split(Regex("[\\s._@-]+")).filter { it.isNotEmpty() }
    if (words.isEmpty()) return "?"
    return (if (words.size == 1) words[0].take(2) else "${words.first()[0]}${words.last()[0]}").uppercase()
}

// A person: initials on a 22% tint of their name hue.
@Composable
fun Avatar(name: String, size: AvatarSize = AvatarSize.Md, modifier: Modifier = Modifier) {
    val hue = nameHue(name, av)
    val style = when (size) { AvatarSize.Sm -> Type.caption
        AvatarSize.Md -> Type.label
        AvatarSize.Lg -> Type.headline }
    Box(
        modifier.size(
            size.dp
        ).clip(CircleShape).background(hue.copy(alpha = 0.22f)).semantics { contentDescription = name },
        contentAlignment = Alignment.Center,
    ) { M3Text(initials(name), style = style.copy(fontWeight = FontWeight.SemiBold), color = hue, maxLines = 1) }
}

enum class ProgressTone { Accent, Ok, Neutral }

fun ProgressTone.color(c: AvColors) = when (this) { ProgressTone.Accent -> c.accentFill
    ProgressTone.Ok -> c.ok
    ProgressTone.Neutral -> c.fgMuted }

// The bar's fill from 0 to 1, clamped.
fun progressFraction(value: Float, max: Float = 1f): Float = if (max <= 0f) 0f else (value / max).coerceIn(0f, 1f)

// A thin pill bar; value null is indeterminate.
@Composable
fun Progress(
    value: Float?,
    modifier: Modifier = Modifier,
    max: Float = 1f,
    small: Boolean = false,
    tone: ProgressTone = ProgressTone.Accent
) {
    val m = modifier.fillMaxWidth().height(if (small) Tokens.sp1 else Tokens.sp2).clip(CircleShape)
    val c = av
    if (value == null) {
        LinearProgressIndicator(
            m,
            color = tone.color(c),
            trackColor = c.hover,
            strokeCap = StrokeCap.Round
        )
    } else {
        LinearProgressIndicator(
            { progressFraction(value, max) },
            m,
            color = tone.color(c),
            trackColor = c.hover,
            strokeCap = StrokeCap.Round,
            gapSize = 0.dp,
            drawStopIndicator = {}
        )
    }
}

// A neutral spinner, never the accent.
@Composable
fun Spinner(small: Boolean = false, modifier: Modifier = Modifier) =
    CircularProgressIndicator(
        modifier.size(if (small) Tokens.iconSm else Tokens.iconMd),
        color = av.fgMuted,
        strokeWidth = Tokens.sp1
    )
