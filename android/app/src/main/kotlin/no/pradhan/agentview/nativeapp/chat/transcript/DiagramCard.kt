package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import io.github.anshuman13.tilework.Divider
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.Mono
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.rememberCopyText

@Composable
fun DiagramCard(src: String, onOpen: (() -> Unit)? = null) {
    val copyText = rememberCopyText()
    var source by rememberSaveable(src) { mutableStateOf(false) }
    val summary = remember(src) { diagramSummary(src) }
    val shape = RoundedCornerShape(Tokens.radiusLg)
    Column(Modifier.fillMaxWidth().clip(shape).border(BorderStroke(Tokens.hairline, palette.border), shape)) {
        Row(
            Modifier.fillMaxWidth().then(
                if (onOpen != null) Modifier.clickable(onClickLabel = "Open diagram", onClick = onOpen) else Modifier
            )
                .padding(start = Tokens.sp6, end = Tokens.sp2),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TileworkIcon("type-hierarchy", null, Tokens.icon, tint = palette.fgMuted)
            Column(Modifier.weight(1f).padding(horizontal = Tokens.sp4, vertical = Tokens.sp4)) {
                Text("Diagram", style = Type.subheadline, color = palette.fg)
                Text(summary, style = Type.caption, color = palette.fgMuted)
            }
            IconBtn("copy", "Copy diagram source", {
                copyText(src, "Diagram")
            })
            IconBtn("code", if (source) "Hide source" else "Show source", { source = !source }, on = source)
        }
        if (source) {
            Divider(color = palette.border, thickness = Tokens.hairline)
            Text(
                src,
                style = Mono,
                color = palette.fg,
                softWrap = false,
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(Tokens.sp6)
            )
        }
    }
}
