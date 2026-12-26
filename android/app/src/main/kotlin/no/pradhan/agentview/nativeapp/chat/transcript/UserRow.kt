package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.anshuman13.tilework.FoundText
import io.github.anshuman13.tilework.Menu
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.MenuLabel
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.LATE_AFTER_MS
import no.pradhan.agentview.nativeapp.chat.composer.Part
import no.pradhan.agentview.nativeapp.chat.composer.markName
import no.pradhan.agentview.nativeapp.chat.composer.sentFiles
import no.pradhan.agentview.nativeapp.chat.composer.userParts
import no.pradhan.agentview.nativeapp.ui.LocalFoundQuery

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun UserBubble(onLongClick: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
        Column(
            Modifier.widthIn(
                max = maxWidth * 0.85f
            ).clip(RoundedCornerShape(Tokens.radiusLg)).background(palette.fg.copy(alpha = 0.05f))
                .then(
                    if (onLongClick != null) {
                        Modifier.combinedClickable(
                            onClick = {},
                            onLongClick = onLongClick
                        )
                    } else {
                        Modifier
                    }
                )
                .padding(horizontal = Tokens.sp8, vertical = Tokens.sp6),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp4),
            content = content,
        )
    }
}

@Composable
internal fun UserRow(hub: Hub, it: Item.User, chat: String, readOnly: Boolean = false) {
    val haptic = LocalHapticFeedback.current
    var menu by remember { mutableStateOf(false) }
    val menuable = !it.stopping && !it.sending && !hub.readOnly && !readOnly
    UserBubble(
        if (menuable) {
            (
                {
                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                    menu = true
                }
                )
        } else {
            null
        }
    ) {
        Menu(menu, { menu = false }) {
            if (it.at > 0) MenuLabel("Sent ${sentAt(it.at, System.currentTimeMillis())}")
            MenuItem("Use again", "reply", {
                menu = false
                hub.useAgain(chat, it.text)
            })
        }
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
            if (it.voice) {
                TileworkIcon(
                    "mic",
                    "Spoken",
                    Tokens.iconSm,
                    Modifier.padding(top = Tokens.gapXs),
                    tint = palette.fgMuted
                )
            }
            Said(hub, chat, it, Modifier.weight(1f, fill = false))
        }
        SendState(it)
    }
}

// The words, and right under them the line of the files, which a tap unfolds.
@Composable
private fun Said(hub: Hub, chat: String, it: Item.User, modifier: Modifier = Modifier) = Column(modifier) {
    val sent = remember(it.text) { sentFiles(it.text) }
    val gap = Arrangement.spacedBy(Tokens.sp4)
    Column(verticalArrangement = gap) { Parts(hub, chat, it, userParts(sent.words)) }
    if (sent.line != null) {
        var open by rememberSaveable(it.id) { mutableStateOf(false) }
        Text(sent.line, Modifier.clickable { open = !open }, style = Type.body, color = palette.fgMuted)
        if (open) {
            Column(Modifier.padding(top = Tokens.sp4), verticalArrangement = gap) { Parts(hub, chat, it, sent.files) }
        }
    }
}

@Composable
private fun Parts(hub: Hub, chat: String, it: Item.User, parts: List<Part>) = parts.forEachIndexed { i, p ->
    when (p) {
        is Part.Text -> FoldText("${it.id}:$i", p.text, if (it.sending) palette.fgMuted else palette.fg)
        is Part.Image -> ChatImage(hub, chat, p.path)
        is Part.File -> Text(markName(p.path), style = Type.footnote, color = palette.fgMuted)
    }
}

@Composable
private fun SendState(it: Item.User) {
    if (it.stopping) {
        Text("Stopping the agent to send this", style = Type.footnote, color = palette.fgMuted)
    } else if (it.sending) {
        Late(it.id)
    } else if (it.alreadyRead) {
        Text("Already read", style = Type.footnote, color = palette.fgMuted)
    }
}

// Says that a message is still on its way once that has taken a while.
@Composable
internal fun Late(id: String) {
    var late by remember(id) { mutableStateOf(false) }
    LaunchedEffect(id) {
        delay(LATE_AFTER_MS)
        late = true
    }
    if (late) Text("Sending…", style = Type.footnote, color = palette.fgMuted)
}

private const val FOLD_LINES = 6

@Composable
private fun FoldText(key: String, text: String, color: Color) {
    var open by rememberSaveable(key) { mutableStateOf(false) }
    var long by remember(key) { mutableStateOf(false) }
    val query = LocalFoundQuery.current
    LaunchedEffect(query) { if (query != null) open = true }
    FoundText(
        AnnotatedString(text),
        query,
        style = Type.body.copy(color = color),
        maxLines = if (open) Int.MAX_VALUE else FOLD_LINES,
        overflow = TextOverflow.Ellipsis,
        onTextLayout = { long = if (open) it.lineCount > FOLD_LINES else it.hasVisualOverflow },
    )
    if (long) {
        MoreRow(if (open) "Show less" else "Show more", { open = !open }, start = 0.dp, wide = false)
    }
}
