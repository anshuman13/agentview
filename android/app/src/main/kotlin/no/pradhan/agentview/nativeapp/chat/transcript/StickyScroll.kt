package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.first
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.loadEarlier

@Composable
internal fun HideNavOnScroll(hub: Hub, listState: LazyListState, atBottom: Boolean) {
    LaunchedEffect(listState) {
        var last = Int.MAX_VALUE to Int.MAX_VALUE
        snapshotFlow {
            Triple(
                listState.isScrollInProgress,
                listState.firstVisibleItemIndex,
                listState.firstVisibleItemScrollOffset
            )
        }.collect { (moving, index, offset) ->
            val pos = index to offset
            if (moving && last.first != Int.MAX_VALUE) {
                if (index > last.first || (index == last.first && offset > last.second)) {
                    hub.shell.navHidden.value = true
                } else if (pos != last) hub.shell.navHidden.value = false
            }
            last = pos
        }
    }
    LaunchedEffect(atBottom) { if (atBottom) hub.shell.navHidden.value = false }
}

// Puts the row at the top of the list; reversed, that is its far edge, so the offset is how much of it is taller than
// the screen.
private suspend fun LazyListState.scrollToTop(index: Int) {
    scrollToItem(index)
    val size = layoutInfo.visibleItemsInfo.firstOrNull { it.index == index }?.size ?: return
    scrollToItem(
        index,
        size - (layoutInfo.viewportSize.height - layoutInfo.beforeContentPadding - layoutInfo.afterContentPadding)
    )
}

// Keeps the newest row in view while the user is at the bottom, and jumps to a turn or a just-sent message.
// A chat opens once with the New line (the row `open`) at the top, held there while the row grows until the reader
// drags.
@Composable
internal fun FollowNewest(
    hub: Hub,
    view: ChatView,
    list: List<FoldRow>,
    listState: LazyListState,
    stick: MutableState<Boolean>,
    pin: MutableState<Boolean>,
    atBottom: Boolean,
    chatId: String,
    open: String?,
    lead: Int
) {
    val rows = view.rows
    val bottom by rememberUpdatedState(atBottom)
    LaunchedEffect(listState) {
        snapshotFlow { listState.isScrollInProgress to bottom }.collect { (moving, at) -> if (moving) stick.value = at }
    }
    val newest = rows.firstOrNull()?.id
    LaunchedEffect(newest, rows.size) { if (stick.value && newest != null) listState.scrollToItem(0) }
    val turn by hub.showTurn.collectAsStateWithLifecycle()
    LaunchedEffect(turn, list) {
        val at = list.indexOfFirst { it.key == turn || (it is FoldRow.Fold && it.hidden.any { h -> h.id == turn }) }
        if (at >= 0) {
            stick.value = false
            listState.animateScrollToItem(at + lead)
        }
        if (turn != null && list.isNotEmpty()) hub.showTurn.value = null
    }
    var opened by rememberSaveable(chatId) { mutableStateOf(false) }
    LaunchedEffect(open, list) {
        if (opened || list.isEmpty()) return@LaunchedEffect
        val at = list.indexOfFirst { it.key == open }
        val info = listState.layoutInfo
        val row = info.visibleItemsInfo.firstOrNull { it.index == at + lead }
        val inView = row != null && row.offset + row.size <= info.viewportEndOffset
        val skip = at < 0 || !stick.value || turn != null
        if (skip || hub.findRequest.value != null || inView) {
            opened = true
            return@LaunchedEffect
        }
        opened = true
        stick.value = false
        pin.value = true
        listState.scrollToTop(at + lead)
        if (listState.firstVisibleItemIndex == 0 && listState.firstVisibleItemScrollOffset < TOP_SLACK_PX) {
            stick.value = true
            pin.value = false
        }
    }
    LaunchedEffect(listState) {
        listState.interactionSource.interactions.collect { if (it is DragInteraction.Start) pin.value = false }
    }
    LaunchedEffect(pin.value, list) {
        if (!pin.value) return@LaunchedEffect
        val at = list.indexOfFirst { it.key == open }
        if (at < 0) return@LaunchedEffect
        val index = at + lead
        snapshotFlow { listState.layoutInfo.visibleItemsInfo.firstOrNull { it.index == index }?.size }.collect { size ->
            if (size != null && pin.value && !stick.value) listState.scrollToTop(index)
        }
    }
    var lastSent by remember { mutableStateOf<String?>(null) }
    val sent = view.sent
    LaunchedEffect(sent) {
        if (lastSent != null) {
            stick.value = true
            pin.value = false
            if (rows.isNotEmpty()) listState.scrollToItem(0)
        }
        lastSent = sent
    }
}

// Shows the turn an outline tap asked for at the top, once the transcript has it.
@Composable
internal fun JumpToTurn(
    hub: Hub,
    turn: String?,
    list: List<FoldRow>,
    listState: LazyListState,
    stick: MutableState<Boolean>,
    pin: MutableState<Boolean>,
    lead: Int
) {
    LaunchedEffect(turn, list) {
        if (turn == null) return@LaunchedEffect
        stick.value = false
        pin.value = false
        val at = list.indexOfFirst { it.key == turn }
        if (at < 0) return@LaunchedEffect
        listState.scrollToTop(at + lead)
        hub.jumpTurn.value = null
    }
}

// Whether older messages load now: a chat that opened on too few replies, or one read to its top. A page that failed
// is not asked for again until a tap.
@Composable
internal fun rememberEarlierDue(
    hub: Hub,
    chatId: String,
    replies: Int,
    loading: Boolean,
    earlier: Int,
    settled: Boolean,
    nearTop: Boolean
): Boolean {
    var tried by remember(chatId) { mutableStateOf(-1) }
    var autoLoads by remember(chatId) { mutableIntStateOf(0) }
    LaunchedEffect(earlier) { if (earlier != tried) tried = -1 }
    val few = needsEarlier(replies, earlier, autoLoads)
    val due = settled && !loading && earlier > 0 && earlier != tried && (few || nearTop)
    LaunchedEffect(due, earlier) {
        if (due) {
            tried = earlier
            if (few) autoLoads++
            hub.loadEarlier()
        }
    }
    return due
}

private const val TOP_SLACK_PX = 80
