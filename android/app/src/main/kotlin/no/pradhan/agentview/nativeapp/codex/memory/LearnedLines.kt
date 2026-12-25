package no.pradhan.agentview.nativeapp.codex.memory

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Rests
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

// What the shown chat learned. The hub is asked once when the chat comes on screen and when a turn ends, not on a
// clock, since only the Mordin tab syncs by itself.
@Composable
internal fun rememberLearned(hub: Hub, chat: String, events: List<ChatEvent>, busy: Boolean): List<Learned> {
    val turn = remember(events, busy) { if (busy) null else turnStartAt(events) }
    WhileStarted(chat, turn) { if (turn != null) hub.codex.sync() }
    val learned by hub.codex.state.select(chat, turn) { chatLearned(it.facts, chat, turn) }
    return learned
}

// Under the newest finished turn: "Remembered: ..." with Undo, or "Wants to remember: ..." with Approve and Reject.
@Composable
internal fun LearnedLines(hub: Hub, learned: List<Learned>) {
    val ops = rememberMemoryOps(hub)
    // An answer moves the lines after it up under the finger.
    Rests(learned.map { it.fact.key to it.saved }) { learned.forEach { LearnedRow(hub, it, ops) } }
}

@Composable
private fun LearnedRow(hub: Hub, l: Learned, ops: MemoryOps) {
    Column(Modifier.padding(top = Tokens.sp4)) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
            verticalAlignment = Alignment.CenterVertically
        ) {
            AvIcon("lightbulb", null, Tokens.iconMd, tint = av.fgMuted)
            Text(l.line, Modifier.weight(1f), style = Type.footnote, color = av.fgMuted)
            if (l.saved && !hub.readOnly) LineButton("Undo") { ops.undoSaved(l.fact) }
        }
        if (!l.saved && !hub.readOnly) {
            Row(
                Modifier.padding(start = Tokens.iconMd + Tokens.sp4),
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
            ) {
                LineButton("Approve", ButtonVariant.Filled) { ops.approve(l.fact) }
                LineButton("Reject") { ops.reject(l.fact) }
            }
        }
    }
}

@Composable
private fun LineButton(text: String, variant: ButtonVariant = ButtonVariant.Outlined, onClick: () -> Unit) =
    Button(text, onClick, variant = variant, size = ButtonSize.Sm)
