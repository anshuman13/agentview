package no.pradhan.agentview.nativeapp.chat.build

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.changedSince
import no.pradhan.agentview.nativeapp.app.hub.send
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.NOT_CONNECTED
import no.pradhan.agentview.nativeapp.net.ReviewFile
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.bringBackCmd
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.select

// What you decided about a turn's changes, in one line, and the way to bring undone ones back: over the box for the
// last turn, under its line for an earlier one. The Mac has the same rules in undone.rs
// (`shared/fixtures/undone.json`).
private const val KEPT_MS = 30 * 86_400_000L
private const val BRING = "Bring back"

private val ReviewFile.states get() = if (hunks.isEmpty()) listOf(state) else hunks.map { it.state }

private fun undoneOf(files: List<ReviewFile>) =
    files.flatMap { it.states }.let { all -> all.count { it == "undone" } to all.size }

private fun are(n: Int) = if (n == 1) "is" else "are"

// The line of changes that are all decided.
fun decidedLine(files: List<ReviewFile>, back: Int?): String {
    val (n, all) = undoneOf(files)
    return when {
        n == 0 && back != null && back > 0 -> "${plural(back, "change")} ${are(back)} back"
        n == 0 -> if (all == 1) "You kept the change" else "You kept the changes"
        n == all -> "You undid ${plural(n, "change")}"
        else -> "You undid $n of ${plural(all, "change")}"
    }
}

data class UndoneOffer(val line: String, val back: Boolean)

fun undoneOffer(files: List<ReviewFile>, undoneAt: Long, now: Long): UndoneOffer {
    if (now - undoneAt > KEPT_MS) return UndoneOffer("Too old to bring back. Copies are kept for 30 days.", false)
    val (n, all) = undoneOf(files)
    val what = if (n == all) "The change${if (n == 1) "" else "s"}" else plural(n, "change")
    return UndoneOffer("$what ${are(n)} undone", true)
}

// The undone changes that are offered over the box: those of the last turn.
fun lastUndone(events: List<ChatEvent>) = events.takeLastWhile { it.kind != "user" || it.queued }
    .lastOrNull { it.kind == "review" }?.takeIf { it.undoneAt != null }

// Over the box.
@Composable
internal fun UndoneLine(hub: Hub, chat: String, session: SessionInfo?) {
    val last by hub.store.state.select { lastUndone(it.events) }
    if (session?.archived != null) return
    last?.let { UndoneRow(hub, chat, it, Modifier.padding(horizontal = Tokens.sp4, vertical = Tokens.sp2)) }
}

// In the chat, under the line of an earlier turn.
@Composable
internal fun EarlierUndone(hub: Hub, ev: ChatEvent) {
    val last by hub.store.state.select { lastUndone(it.events)?.id }
    val archived by hub.store.state.select { it.session?.archived != null }
    if (last != ev.id && !archived) UndoneRow(hub, hub.store.wanted, ev)
}

@Composable
private fun UndoneRow(hub: Hub, chat: String, ev: ChatEvent, modifier: Modifier = Modifier) {
    val offer = undoneOffer(ev.files, ev.undoneAt ?: return, System.currentTimeMillis())
    var state by remember(ev.id) { mutableStateOf<Bringing?>(null) }
    val scope = rememberCoroutineScope()
    val bring = { over: List<String> ->
        state = Bringing.Going
        scope.launch { state = hub.send(bringBackCmd(ev.id, over), chat)?.let { Bringing.Failed(it) } }
        Unit
    }
    // Looks first which files changed since the undo.
    val ask = {
        state = Bringing.Going
        scope.launch {
            attempt { hub.changedSince(chat, ev.id) }.fold(
                { if (it.isEmpty()) bring(it) else state = Bringing.Changed(it) },
                { state = Bringing.Failed(it.message ?: NOT_CONNECTED) }
            )
        }
        Unit
    }
    Row(
        modifier.fillMaxWidth().clip(RoundedCornerShape(Tokens.radiusLg)).background(av.sunken)
            .padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
    ) {
        Text(offer.line, Modifier.weight(1f), style = Type.subheadline, color = av.fg)
        if (offer.back && !hub.readOnly) {
            Button(BRING, ask, size = ButtonSize.Sm, enabled = state != Bringing.Going)
        }
    }
    when (val s = state) {
        is Bringing.Changed -> WriteOver(s.files, { bring(s.files) }) { state = null }
        is Bringing.Failed -> NotBack(s.why, ask) { state = null }
        else -> Unit
    }
}

private sealed interface Bringing {
    data object Going : Bringing

    // These changed since the undo, so it asks first.
    data class Changed(val files: List<String>) : Bringing
    data class Failed(val why: String) : Bringing
}

@Composable
private fun WriteOver(files: List<String>, onBring: () -> Unit, onDismiss: () -> Unit) = Question(
    "Write over your later changes?",
    "These files changed after the undo. They get the text they had before it:",
    BRING,
    onBring,
    onDismiss
) {
    files.forEach {
        Row(
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
            verticalAlignment = Alignment.CenterVertically
        ) {
            AvIcon("file-code", null, Tokens.icon, tint = av.fgMuted)
            Text(it, style = Type.body, color = av.fg)
        }
    }
}

@Composable
private fun NotBack(why: String, onRetry: () -> Unit, onDismiss: () -> Unit) =
    Question("The changes are not back", why, "Retry", onRetry, onDismiss) {}

@Composable
private fun Question(
    title: String,
    text: String,
    act: String,
    onAct: () -> Unit,
    onDismiss: () -> Unit,
    more: @Composable () -> Unit
) = Sheet(onDismiss, title) {
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        Text(text, style = Type.body, color = av.fgMuted)
        more()
        Button(act, onAct, variant = ButtonVariant.Filled, fill = true)
        Button("Cancel", onDismiss, variant = ButtonVariant.Plain, fill = true)
    }
}
