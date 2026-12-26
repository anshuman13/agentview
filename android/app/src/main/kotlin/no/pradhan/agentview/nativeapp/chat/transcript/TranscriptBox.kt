package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.AnnotatedString
import io.github.anshuman13.tilework.Divider
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.PrefsKeyValue

// A link-coloured text action at the right of a card header (web OpenLink).
@Composable
internal fun LinkAction(label: String, onClick: () -> Unit) {
    Box(
        Modifier.heightIn(
            min = Tokens.touch
        ).clickable(onClickLabel = label, onClick = onClick).padding(horizontal = Tokens.sp4),
        contentAlignment = Alignment.Center
    ) {
        Text(label, style = Type.callout, color = palette.link)
    }
}

// The Report card header (icon, headline title, action) over a hairline and the body;
// the header toggles the body, and the open state is kept per box id on this device.
// With onOpen the card has no body to fold: the header opens the thing instead. A plain box is a faint line at the
// right until opened.
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun TranscriptBox(
    hub: Hub,
    id: String,
    title: CharSequence,
    meta: String = "",
    state: (@Composable RowScope.() -> Unit)? = null,
    action: (@Composable RowScope.() -> Unit)? = null,
    summary: String? = null,
    reserveSummary: Boolean = false,
    defaultOpen: Boolean = false,
    open: Boolean? = null,
    onToggle: (() -> Unit)? = null,
    plain: Boolean = false,
    icon: String? = null,
    onOpen: (() -> Unit)? = null,
    onLongClick: (() -> Unit)? = null,
    content: @Composable () -> Unit = {},
) {
    val kv = remember(hub) { PrefsKeyValue(hub.prefs) }
    var saved by remember(id) { mutableStateOf(readBox(kv, id, defaultOpen)) }
    val shown = open ?: saved
    val shape = RoundedCornerShape(Tokens.radiusLg)
    val toggle = {
        if (onToggle != null) {
            onToggle()
        } else {
            saved = !saved
            saveBox(kv, id, saved)
        }
    }
    if (plain && !shown) {
        Row(
            Modifier.fillMaxWidth().heightIn(
                min = Tokens.touchSm
            ).clickable(onClick = toggle).padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp2, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TileworkIcon("chevron-right", null, Tokens.iconSm, tint = palette.fgFaint)
            if (title is AnnotatedString) {
                Text(
                    title,
                    Modifier.weight(1f, fill = false),
                    style = Type.footnote,
                    color = palette.fgMuted
                )
            } else {
                Text(
                    title.toString(),
                    Modifier.weight(1f, fill = false),
                    style = Type.footnote,
                    color = palette.fgMuted
                )
            }
            state?.invoke(this)
        }
        return
    }
    Column(Modifier.fillMaxWidth().border(BorderStroke(Tokens.hairline, palette.borderCard), shape).clip(shape)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = Tokens.rowOne).let {
                if (onLongClick != null) {
                    it.combinedClickable(
                        onLongClick = onLongClick,
                        onClick = onOpen ?: toggle
                    )
                } else {
                    it.clickable(onClick = onOpen ?: toggle)
                }
            }.padding(start = Tokens.listPad, end = Tokens.sp4, top = Tokens.sp4, bottom = Tokens.sp4),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
        ) {
            val chevron = if (shown) "chevron-down" else "chevron-right"
            if (icon != null) {
                TileworkIcon(
                    icon,
                    null,
                    Tokens.icon,
                    tint = palette.fgMuted
                )
            } else {
                TileworkIcon(chevron, null, Tokens.iconSm, tint = palette.fgMuted)
            }
            Column(Modifier.weight(1f)) {
                Text(
                    title.toString(),
                    style = Type.headline,
                    color = palette.fg
                )
                if (meta.isNotEmpty()) {
                    Text(
                        meta,
                        style = Type.meta,
                        color = palette.metaFg
                    )
                }
            }
            state?.invoke(this)
            action?.invoke(this)
            if (icon != null && onOpen == null) TileworkIcon(chevron, null, Tokens.iconSm, tint = palette.fgFaint)
        }
        if (!summary.isNullOrEmpty()) {
            Text(
                summary,
                Modifier.padding(
                    start = Tokens.listPad + Tokens.leadWidth + Tokens.sp8,
                    end = Tokens.listPad,
                    bottom = Tokens.sp6
                ),
                style = Type.meta,
                color = palette.metaFg,
                minLines = if (reserveSummary) 2 else 1
            )
        }
        if (shown && onOpen == null) {
            Divider(color = palette.borderCard, thickness = Tokens.hairline)
            content()
        }
    }
}
