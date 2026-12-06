package no.pradhan.agentview.nativeapp.chat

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
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Divider
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.LocalNotice
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// A mermaid block in a reply: a "Diagram" header with the first node labels, Copy and Source. A tap opens the viewer.
@Composable
fun DiagramCard(src: String, onOpen: (() -> Unit)? = null) {
    val clip = LocalClipboardManager.current
    val notice = LocalNotice.current
    var source by rememberSaveable(src) { mutableStateOf(false) }
    val summary = remember(src) { diagramSummary(src) }
    val shape = RoundedCornerShape(Tokens.radiusLg)
    Column(Modifier.fillMaxWidth().clip(shape).border(BorderStroke(Tokens.hairline, av.border), shape)) {
        Row(
            Modifier.fillMaxWidth().then(
                if (onOpen != null) Modifier.clickable(onClickLabel = "Open diagram", onClick = onOpen) else Modifier
            )
                .padding(start = Tokens.sp6, end = Tokens.sp2),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            AvIcon("type-hierarchy", null, Tokens.icon, tint = av.fgMuted)
            Column(Modifier.weight(1f).padding(horizontal = Tokens.sp4, vertical = Tokens.sp3)) {
                Text("Diagram", style = Type.subheadline, color = av.fg)
                Text(summary, style = Type.caption, color = av.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            IconBtn("copy", "Copy diagram source", {
                clip.setText(AnnotatedString(src))
                notice?.invoke("Diagram copied")
            })
            IconBtn("code", if (source) "Hide source" else "Show source", { source = !source }, on = source)
        }
        if (source) {
            Divider(color = av.border, thickness = Tokens.hairline)
            Text(
                src,
                style = Mono,
                color = av.fg,
                softWrap = false,
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(Tokens.sp6)
            )
        }
    }
}
