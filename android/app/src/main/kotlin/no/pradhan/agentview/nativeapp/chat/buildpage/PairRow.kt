package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// A line with a value at its end, such as a task and its state. The value goes under it when they do not fit beside
// each other, so neither is cut.
@Composable
internal fun PairRow(
    label: String,
    value: String = "",
    color: Color = av.fgMuted,
    style: TextStyle = Type.footnote,
    onClick: (() -> Unit)? = null
) = Column {
    Hairline()
    Row(
        Modifier.fillMaxWidth().heightIn(min = Tokens.rowOne)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp2),
        verticalAlignment = Alignment.CenterVertically
    ) {
        FlowRow(
            Modifier.weight(1f),
            horizontalArrangement = Arrangement.SpaceBetween,
            itemVerticalAlignment = Alignment.CenterVertically
        ) {
            Text(label, Modifier.padding(end = Tokens.sp6), style = Type.body, color = av.fg)
            if (value.isNotEmpty()) Text(value, style = style, color = color)
        }
        if (onClick != null) AvIcon("chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
    }
}

// Running text under a heading or a picture.
@Composable
internal fun PageText(text: String, style: TextStyle = Type.body, color: Color = av.fg) = Text(
    text,
    Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
    style = style,
    color = color
)
