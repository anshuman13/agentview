package no.pradhan.agentview.nativeapp.ui

import io.github.anshuman13.tilework.Panel
import io.github.anshuman13.tilework.color

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

private const val COVER_RATIO_W = 16f
private const val COVER_RATIO_H = 10f

// Grey list card for Travel trips and Sketches: 16:10 cover on top, title and caption below.
@Composable
fun Card(
    title: String,
    modifier: Modifier = Modifier,
    meta: String? = null,
    selected: Boolean = false,
    cover: (@Composable () -> Unit)? = null,
    onClick: (() -> Unit)? = null,
    menu: (@Composable () -> Unit)? = null,
    content: (@Composable ColumnScope.() -> Unit)? = null,
) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    val ring = BorderStroke(Tokens.hairline, if (selected) av.borderStrong else av.border)
    val click = if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier
    Column(
        modifier.fillMaxWidth().clip(
            shape
        ).background(
            av.groupCard
        ).background(
            if (selected) av.selected else Color.Transparent
        ).border(ring, shape).semantics { this.selected = selected }.then(click)
    ) {
        if (cover != null) {
            Box(Modifier.fillMaxWidth().aspectRatio(COVER_RATIO_W / COVER_RATIO_H).background(av.groupCard)) { cover() }
            HorizontalDivider(color = av.border, thickness = Tokens.hairline)
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(
                Modifier.weight(
                    1f
                ).padding(
                    start = Tokens.sp6,
                    end = if (menu != null) Tokens.sp2 else Tokens.sp6,
                    top = Tokens.sp6,
                    bottom = Tokens.sp6
                ),
                verticalArrangement = Arrangement.spacedBy(Tokens.gapXs)
            ) {
                Text(
                    title,
                    style = Type.body.copy(fontWeight = FontWeight.Medium),
                    color = av.fg,
                )
                if (!meta.isNullOrEmpty()) {
                    Text(
                        meta,
                        style = Type.meta,
                        color = av.metaFg,
                    )
                }
                content?.invoke(this)
            }
            if (menu != null) Box(Modifier.padding(end = Tokens.sp2)) { menu() }
        }
    }
}

// Columns of a card grid (web .ui-card-grid): as many 220dp tracks as fit, one column at 600dp and below.
fun cardColumns(width: Dp, gap: Dp = Tokens.sp6): Int =
    if (width <= 600.dp) 1 else ((width + gap) / (220.dp + gap)).toInt().coerceAtLeast(1)

@Composable
fun <T> CardGrid(items: List<T>, modifier: Modifier = Modifier, card: @Composable (T) -> Unit) {
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val cols = cardColumns(maxWidth)
        Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
            items.chunked(cols).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
                    row.forEach { Box(Modifier.weight(1f)) { card(it) } }
                    repeat(cols - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

// A button of a card's title takes no more height than this. Its touch target reaches over the space around it.
private fun Modifier.lowRow() = layout { inside, room ->
    val button = inside.measure(room.copy(minHeight = 0))
    val height = minOf(button.height, Tokens.controlMd.roundToPx())
    layout(button.width, height) { button.place(0, (height - button.height) / 2) }
}

// The grey box over the rows it is about: what could not be saved, and Retry.
@Composable
fun RetryBox(text: String, retry: () -> Unit, modifier: Modifier = Modifier) = Row(
    modifier.fillMaxWidth().background(av.sunken, RoundedCornerShape(Tokens.radiusLg))
        .padding(horizontal = Tokens.sp8, vertical = Tokens.sp6),
    Arrangement.spacedBy(Tokens.sp6),
    Alignment.CenterVertically
) {
    Text(text, Modifier.weight(1f), style = Type.body, color = av.fg)
    Button("Retry", retry, variant = ButtonVariant.Raised, size = ButtonSize.Sm)
}

// The card a chat asks with (a permission, a plan, a question, an Auto mode block, a
// review of changes). The Panel, one header line (the title, or a muted label with `muted`, then `meta` and `trailing`
// at its end), then the body.
@Composable
fun AskCard(
    title: String,
    modifier: Modifier = Modifier,
    muted: Boolean = false,
    meta: String = "",
    trailing: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Panel(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                title,
                Modifier.weight(1f),
                style = if (muted) Type.label else Type.headline.copy(fontWeight = FontWeight.Medium),
                color = if (muted) av.fgMuted else av.fg
            )
            if (meta.isNotEmpty()) Text(meta, style = Type.body, color = av.fgMuted)
            trailing?.let { Box(Modifier.lowRow()) { it() } }
        }
        content()
    }
}
