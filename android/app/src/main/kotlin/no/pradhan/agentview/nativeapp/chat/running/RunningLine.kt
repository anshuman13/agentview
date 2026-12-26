package no.pradhan.agentview.nativeapp.chat.running

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.ChatTalk
import no.pradhan.agentview.nativeapp.chat.allwork.openAllWork
import no.pradhan.agentview.nativeapp.chat.rememberReading
import no.pradhan.agentview.nativeapp.chat.transcript.ChatView
import no.pradhan.agentview.nativeapp.chat.work.Families
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.ui.select

// The line above the box: All work of this chat, and the other chats that run or need you. withChats is false where the
// Sessions list is already beside the chat.
@Composable
internal fun Running(hub: Hub, talk: ChatTalk, withChats: Boolean) {
    val work = talk.work
    val reading = rememberReading(hub)
    val here = talk.view.events.isNotEmpty() && !rememberUnderReply(hub, talk)
    val elsewhere = withChats && work.elsewhere.isNotEmpty()
    if (!here && !elsewhere) return
    val needsYou = work.needsHere || (elsewhere && work.needsElsewhere)
    AnimatedVisibility(
        !reading || needsYou,
        enter = expandVertically(tween(Tokens.dur * 2)),
        exit = shrinkVertically(tween(Tokens.dur * 2))
    ) {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            if (here) Here(work.needsHere) { hub.openAllWork(talk.live.id) } else Spacer(Modifier)
            if (elsewhere) Elsewhere(work) { talk.panels.chats = true }
        }
    }
}

// Under the last reply stands a way to All work of its own.
@Composable
private fun rememberUnderReply(hub: Hub, talk: ChatTalk): Boolean {
    val waits by hub.store.state.select { waitedCommand(it.session) != null }
    return !talk.running && !waits && !talk.work.needsHere && talk.view.finished.isNotEmpty()
}

@Composable
private fun Here(needsYou: Boolean, onClick: () -> Unit) {
    val needs = palette.warn
    Row(
        Modifier.heightIn(min = Tokens.touch).clickable(onClick = onClick)
            .padding(start = Tokens.listPad, end = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        Text(
            buildAnnotatedString {
                append("All work")
                if (needsYou) {
                    append(" \u00b7 ")
                    withStyle(SpanStyle(color = needs)) { append("needs you") }
                }
            },
            style = Type.footnote,
            color = palette.fgMuted
        )
        TileworkIcon("chevron-right", null, Tokens.iconSm, tint = palette.fgMuted)
    }
}

@Composable
private fun Elsewhere(work: RunningWork, onClick: () -> Unit) = Row(
    Modifier.heightIn(min = Tokens.touch).clickable(onClickLabel = "Show chats", onClick = onClick)
        .padding(start = Tokens.sp4, end = Tokens.listPad),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
) {
    Text(work.elsewhere, style = Type.footnote, color = if (work.needsElsewhere) palette.warn else palette.fgMuted)
    TileworkIcon("chevron-right", null, Tokens.iconSm, tint = palette.fgMuted)
}

@Composable
internal fun rememberRunningWork(hub: Hub, live: LiveChat, view: ChatView): RunningWork {
    val chats by hub.store.state.select { it.live }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    return remember(live, chats, ws.saved, view.agents) {
        runningWork(live, chats, Families(ws.saved, chats).childrenOf(live), view.agents)
    }
}
