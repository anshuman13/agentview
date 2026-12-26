package no.pradhan.agentview.nativeapp.chat.find

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.turnTo
import no.pradhan.agentview.nativeapp.chat.ChatFinds
import no.pradhan.agentview.nativeapp.chat.old.FoundList
import no.pradhan.agentview.nativeapp.chat.old.FoundMessage
import no.pradhan.agentview.nativeapp.chat.transcript.ChatView
import no.pradhan.agentview.nativeapp.chat.transcript.holdAtTop
import kotlin.math.abs

// Under the chat's header while it stands at a hit: the words, which hit it is, and the way to the next and the
// previous one. A tap on the words goes back to the list.
@Composable
internal fun FindBar(hub: Hub, find: ChatFind, onList: () -> Unit, onClose: () -> Unit) {
    val at = find.at ?: return
    val count = find.hits?.size ?: return
    val go = { on: Boolean -> find.goTo(stepped(at, count, on))?.let { hub.goTo.value = it } ?: Unit }
    BackHandler(onBack = onClose)
    Row(
        Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.sp2),
        verticalAlignment = Alignment.CenterVertically
    ) {
        OneLine(
            find.of,
            Modifier.weight(1f).clickable(onClickLabel = "Show what was found", onClick = onList)
                .padding(vertical = Tokens.sp4),
            style = Type.callout
        )
        Text(
            "${at + 1} of $count",
            Modifier.padding(horizontal = Tokens.sp4),
            style = Type.meta,
            color = palette.fgMuted
        )
        IconBtn("arrow-up", "Previous", { go(false) })
        IconBtn("arrow-down", "Next", { go(true) })
        IconBtn("close", "Close", onClose)
    }
}

// Opens the chat at the message Find goes to. The part it is in loads alone when it is not there, and one among the
// steps of a turn opens these.
@Composable
internal fun OpenAtGoTo(
    hub: Hub,
    finds: ChatFinds,
    view: ChatView,
    list: FoundList,
    onLeaveLatest: () -> Unit,
    onOpenSteps: (String) -> Unit
) {
    val to by hub.goTo.collectAsStateWithLifecycle()
    var landed by remember(view.chat) { mutableStateOf<Landed?>(null) }
    var there by remember(to) { mutableStateOf(false) }
    val leaveLatest by rememberUpdatedState(onLeaveLatest)
    val openSteps by rememberUpdatedState(onOpenSteps)
    LaunchedEffect(to) {
        val go = to ?: return@LaunchedEffect
        leaveLatest()
        there = hub.turnTo(view.chat, go.id)
        if (!there) {
            hub.goTo.value = null
            finds.onMissed()
        }
    }
    LaunchedEffect(to, there, view) {
        val go = to?.takeIf { there } ?: return@LaunchedEffect
        // The rows follow the messages a moment later, which starts this again.
        if (view.events.none { it.id == go.id }) return@LaunchedEffect
        val fold = list.foldOf(go.id)
        val row = list.showTop(fold?.key ?: go.id) { r -> abs((view.ats[r] ?: 0L) - go.at) }
        if (fold != null && go.query != null) openSteps(fold.id)
        finds.found.value = go.query?.let { FoundMessage(go.id, it, word = true) }
        hub.goTo.value = null
        landed = row?.let { (key, at) -> Landed(key, at) }
    }
    LaunchedEffect(landed) { landed?.let { list.state.holdAtTop(it.row, it.at) } }
}

// The row the chat was opened at, new each time.
private class Landed(val row: String, val at: Int)
