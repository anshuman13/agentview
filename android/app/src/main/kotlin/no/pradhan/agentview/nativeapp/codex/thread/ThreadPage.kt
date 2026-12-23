package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.codex.CANT_REACH
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.syncedAt
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// So many messages from the oldest one shown, the ones before it are added.
private const val NEAR_OLDEST = 10

// The thread with Mordin, the oldest message at the top. The list is laid out from the bottom, so it opens there and
// stays there when older messages are added. foot is what stands under the last message, which it is given.
@Composable
fun ThreadPage(
    st: CodexState,
    profile: String?,
    now: Long,
    does: ThreadDoes,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
    foot: @Composable (last: Message?) -> Unit = {}
) {
    val messages = remember(st.thread, st.items, st.briefs, profile) {
        threadOf(st.thread, st.items, profile, st.briefs)
    }
    var limit by rememberSaveable(profile) { mutableIntStateOf(THREAD_PAGE) }
    val shown = remember(messages, limit) { messages.takeLast(limit).asReversed() }
    val list = rememberLazyListState()
    LaunchedEffect(list, messages.size, profile) {
        snapshotFlow { list.lastShown() }.collect {
            if (it >= limit - NEAR_OLDEST) limit = moreMessages(limit, messages.size)
        }
    }
    ShowNewest(list, messages.lastOrNull())
    Column(modifier.fillMaxSize()) {
        if (st.error != null) CantReach(st, now, onRetry)
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth(),
            list,
            contentPadding = PaddingValues(bottom = Tokens.sp4),
            reverseLayout = true,
            verticalArrangement = Arrangement.spacedBy(Tokens.sp6, Alignment.Bottom)
        ) {
            item(key = "foot") { foot(messages.lastOrNull()) }
            items(shown, key = { it.key }) { MessageView(it, st, now, profile == null, does) }
        }
    }
}

private fun LazyListState.lastShown() = layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0

// A message that comes in, or was sent from another tab, is shown even when the reader was further up.
@Composable
private fun ShowNewest(list: LazyListState, newest: Message?) {
    var seen by rememberSaveable { mutableLongStateOf(newest?.at ?: 0L) }
    LaunchedEffect(newest?.key) {
        val at = newest?.at ?: return@LaunchedEffect
        if (at <= seen) return@LaunchedEffect
        seen = at
        // The foot is the first item from the bottom. A request holds until the new rows are laid out.
        list.requestScrollToItem(0)
    }
}

@Composable
private fun CantReach(st: CodexState, now: Long, onRetry: () -> Unit) = Row(
    Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad).padding(top = Tokens.sp2, bottom = Tokens.sp6),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
    verticalAlignment = Alignment.CenterVertically
) {
    Column(Modifier.weight(1f)) {
        Text(if (st.error == CANT_REACH) CANT_REACH else "Not synced with Mordin", style = Type.body, color = av.fg)
        Text(syncedAt(st.lastSync, now, "updated"), style = Type.meta, color = av.fgMuted)
    }
    Button("Try again", onRetry, variant = ButtonVariant.Filled)
}
