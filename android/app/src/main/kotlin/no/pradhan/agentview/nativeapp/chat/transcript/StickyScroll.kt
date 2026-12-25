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
import androidx.compose.ui.platform.LocalDensity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.first
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.loadEarlier
import no.pradhan.agentview.nativeapp.ui.Tokens

// The bars make room while the reader scrolls down through the chat; scrolling up or the end brings them back.
@Composable
internal fun ReadOnScroll(hub: Hub, listState: LazyListState, atBottom: Boolean) {
    val bottom by rememberUpdatedState(atBottom)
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
                val older = index > last.first || (index == last.first && offset > last.second)
                if (pos != last) hub.shell.reading.value = !older && !bottom
            }
            last = pos
        }
    }
    LaunchedEffect(atBottom) { if (atBottom) hub.shell.reading.value = false }
}

// The prompt of the turn the row at this place of the newest-first list is in; null on a prompt whose start shows.
internal fun promptAbove(list: List<FoldRow>, at: Int, cut: Boolean = false): Item.User? {
    fun userAt(i: Int) = (list.getOrNull(i) as? FoldRow.Row)?.it as? Item.User
    if (at !in list.indices || (!cut && userAt(at) != null)) return null
    return (at..list.lastIndex).firstNotNullOfOrNull(::userAt)
}

// Tells the header which prompt the top of the screen belongs to once the start of that prompt is out of view.
@Composable
internal fun TrackPrompt(
    listState: LazyListState,
    list: List<FoldRow>,
    lead: Int,
    atBottom: Boolean,
    onPrompt: (Item.User?) -> Unit
) {
    val rows by rememberUpdatedState(list)
    val before by rememberUpdatedState(lead)
    val bottom by rememberUpdatedState(atBottom)
    val tell by rememberUpdatedState(onPrompt)
    val firstLine = with(LocalDensity.current) { (Tokens.sp12 + Tokens.sp6).roundToPx() }
    LaunchedEffect(listState, firstLine) {
        snapshotFlow {
            val info = listState.layoutInfo
            val top = info.visibleItemsInfo.lastOrNull()
            if (bottom || top == null) {
                null
            } else {
                promptAbove(rows, top.index - before, top.offset + top.size - info.viewportEndOffset > firstLine)
            }
        }.collect { tell(it) }
    }
}

// Puts the row at the top of the list; reversed, that is its far edge, so the offset is how much of it is taller than
// the screen.
private suspend fun LazyListState.scrollToTop(index: Int) {
    scrollToItem(index)
    val size = layoutInfo.visibleItemsInfo.firstOrNull { it.index == index }?.size ?: return
    scrollToItem(index, overScreen(size))
}

private fun LazyListState.overScreen(size: Int) =
    size - (layoutInfo.viewportSize.height - layoutInfo.beforeContentPadding - layoutInfo.afterContentPadding)

// Keeps the newest row in view while the user is at the bottom, and jumps to a turn or a just-sent message.
// A chat opens once with the reply that came since (the row `open`) at the top, held there while the row grows until
// the reader drags.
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
    // The Working or failed line comes under the newest row, and the list would stay at that row.
    LaunchedEffect(newest, rows.size, lead) { if (stick.value && newest != null) listState.scrollToItem(0) }
    // Your own message comes into view, also when you had scrolled up.
    val said = (rows.firstOrNull() as? Item.User)?.takeIf { it.sending }?.id
    LaunchedEffect(said) {
        if (said == null) return@LaunchedEffect
        stick.value = true
        listState.scrollToItem(0)
    }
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
        val skip = at < 0 || !stick.value || turn != null || hub.places.goesBack(chatId)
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
            // A size can arrive while the list lays out, so the move waits for the next time it does.
            if (size != null && pin.value && !stick.value) {
                listState.requestScrollToItem(index, listState.overScreen(size))
            }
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

// Shows the turn a tap in the header asked for at the top, once the transcript has it.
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
