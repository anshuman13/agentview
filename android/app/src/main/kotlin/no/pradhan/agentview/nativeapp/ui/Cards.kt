package no.pradhan.agentview.nativeapp.ui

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
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

private const val COVER_RATIO_W = 16f
private const val COVER_RATIO_H = 10f

// Grey list card (web ui/Card.tsx) for Travel trips and Sketches: 16:10 cover on top, title and caption below.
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
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                if (!meta.isNullOrEmpty()) {
                    Text(
                        meta,
                        style = Type.meta,
                        color = av.metaFg,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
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

// Grid of cards for a non-lazy page; rows fill the width with equal columns.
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

// web ui/ApprovalCard.tsx AskCard: the card a chat asks with (a permission, a plan, a question, an Auto mode block, a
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
                style = if (muted) Type.label else Type.headline,
                color = if (muted) av.fgMuted else av.fg
            )
            if (meta.isNotEmpty()) Text(meta, style = Type.label, color = av.fgMuted)
            trailing?.invoke()
        }
        content()
    }
}

data class ApprovalFact(val label: String, val value: String)

// web ui/ApprovalCard.tsx: every yes or no in one shape. The header line with the pencil (Edit), the facts (To,
// Subject, Attachment), the exact text that goes out, then Not now and one Filled button named for the act. onAct
// gets the text as shown, so an edit made a moment ago is what goes out.
@Composable
fun ApprovalCard(
    title: String,
    text: String,
    act: String,
    onAct: (String) -> Unit,
    modifier: Modifier = Modifier,
    facts: List<ApprovalFact> = emptyList(),
    onNotNow: (() -> Unit)? = null,
    onEdit: ((String) -> Unit)? = null,
    busy: Boolean = false,
    error: String = "",
    quiet: Boolean = false,
    extra: (@Composable () -> Unit)? = null,
) {
    var editing by remember(text) { mutableStateOf(false) }
    var draft by remember(text) { mutableStateOf(text) }
    // The text as shown goes out; an open edit is kept first.
    val go = {
        val shown = if (editing) draft.trim() else text
        if (editing) editing = false
        if (shown != text) onEdit?.invoke(shown)
        onAct(shown)
    }
    val pencil = onEdit?.takeIf { !editing }?.let { { editing = true } }
    val label = error.ifEmpty { null }?.let { "Retry" } ?: act
    Column(
        modifier.fillMaxWidth().clip(
            RoundedCornerShape(Tokens.radiusSm)
        ).background(av.groupCard).padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        ApprovalHead(title, facts, pencil)
        ApprovalText(editing, draft, text, act) { draft = it }
        extra?.invoke()
        if (error.isNotEmpty()) Text("Not done: $error", style = Type.meta, color = av.err)
        ApprovalBar(label, quiet, busy, onNotNow, go)
    }
}

@Composable
private fun ApprovalHead(title: String, facts: List<ApprovalFact>, onEdit: (() -> Unit)?) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(title, Modifier.weight(1f), style = Type.meta, color = av.metaFg, maxLines = 1)
        if (onEdit != null) IconBtn("edit", "Edit", onEdit)
    }
    facts.forEach { f ->
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
            Text(f.label, style = Type.meta, color = av.metaFg)
            Text(f.value, style = Type.meta, color = av.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun ApprovalBar(label: String, quiet: Boolean, busy: Boolean, onNotNow: (() -> Unit)?, onAct: () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.sp4, Alignment.End)) {
        if (onNotNow != null) {
            Button("Not now", onNotNow, variant = ButtonVariant.Plain, size = ButtonSize.Sm, enabled = !busy)
        }
        Button(
            label,
            onAct,
            variant = if (quiet) ButtonVariant.Gray else ButtonVariant.Filled,
            size = ButtonSize.Sm,
            enabled = !busy
        )
    }
}

@Composable
private fun ApprovalText(editing: Boolean, draft: String, text: String, act: String, onDraft: (String) -> Unit) {
    if (editing) {
        TextField(draft, onDraft, minLines = 3, placeholder = "$act text")
    } else {
        Text(text, style = Type.body, color = av.fg)
    }
}

// A board tile (web ui/Tile.tsx): surface fill, large radius, at least 56dp high, a tap to open and a trailing slot
// for its More. Lifted while dragged.
@Composable
fun Tile(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    lifted: Boolean = false,
    onClickLabel: String? = null,
    trailing: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Row(
        modifier.fillMaxWidth().defaultMinSize(minHeight = Tokens.sp24 + Tokens.sp4).clip(
            RoundedCornerShape(Tokens.radiusLg)
        ).background(if (lifted) av.selected else av.surface)
            .clickable(role = Role.Button, onClickLabel = onClickLabel, onClick = onClick)
            .padding(start = Tokens.sp8),
    ) {
        Column(Modifier.weight(1f).padding(vertical = Tokens.sp8), content = content)
        trailing?.invoke()
    }
}

// A row's leading icon on a square tinted in its colour: the wiki's page and note glyphs (Android only).
@Composable
fun IconTile(icon: String, tint: Color, modifier: Modifier = Modifier) = Box(
    modifier.size(Tokens.leadWidth + Tokens.sp2).clip(RoundedCornerShape(Tokens.radiusSm)).background(tint.tinted()),
    contentAlignment = Alignment.Center
) {
    AvIcon(icon, null, tint = tint)
}
