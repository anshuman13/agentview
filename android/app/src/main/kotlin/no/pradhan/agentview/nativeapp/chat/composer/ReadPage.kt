package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.chat.chats.rememberAskReady
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.DialogBars
import no.pradhan.agentview.nativeapp.ui.DiffLine
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.noTaps
import no.pradhan.agentview.nativeapp.workspace.DiffCodeLine
import no.pradhan.agentview.nativeapp.workspace.langOf

// What the foot of a page knows: whether the last line was on screen, the way there, and the first item on screen.
internal class ReadFoot(val ended: Boolean, val toEnd: () -> Unit, val top: () -> Int)

// What is read whole before it is allowed, over the whole screen. Back leaves it open.
@Composable
internal fun ReadPage(
    name: String,
    chat: String,
    onBack: () -> Unit,
    foot: @Composable (ReadFoot) -> Unit,
    body: LazyListScope.() -> Unit
) {
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var ended by remember { mutableStateOf(false) }
    LaunchedEffect(list) {
        snapshotFlow { list.atEnd() }.first { it }
        ended = true
    }
    FullScreen(name, chat, onBack) {
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), list, PaddingValues(Tokens.listPad)) { body() }
        Hairline()
        Column(Modifier.padding(vertical = Tokens.sp6)) {
            val toEnd: () -> Unit = { scope.launch { list.scrollToItem(list.layoutInfo.totalItemsCount) } }
            foot(ReadFoot(ended, toEnd) { list.firstVisibleItemIndex })
        }
    }
}

private fun LazyListState.atEnd(): Boolean {
    val last = layoutInfo.visibleItemsInfo.lastOrNull() ?: return false
    return last.index == layoutInfo.totalItemsCount - 1 && last.offset + last.size <= layoutInfo.viewportEndOffset + 1
}

@Composable
private fun FullScreen(
    name: String,
    chat: String,
    onBack: () -> Unit,
    content: @Composable ColumnScope.() -> Unit
) = Dialog(onBack, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
    DialogBars()
    Column(Modifier.fillMaxSize().background(av.bg).systemBarsPadding()) {
        ReadHead(name, chat, onBack)
        content()
    }
}

// As a chat's header: Back, the name, and the chat under it.
@Composable
private fun ReadHead(name: String, chat: String, onBack: () -> Unit) = Row(
    Modifier.fillMaxWidth().padding(horizontal = Tokens.sp2, vertical = Tokens.gapXs),
    verticalAlignment = Alignment.CenterVertically
) {
    IconBtn("arrow-left", "Back", onBack, tint = av.fg)
    Column(Modifier.weight(1f).heightIn(min = Tokens.touch).padding(Tokens.sp2), Arrangement.Center) {
        OneLine(name, style = Type.headline.copy(fontWeight = FontWeight.Medium))
        if (chat.isNotEmpty()) OneLine(chat, style = Type.footnote, color = av.fgMuted)
    }
}

// The main button at the foot, once it is another one than Go to the end. It takes no taps at first: a double tap
// must not allow.
@Composable
internal fun EndButton(label: String, onClick: () -> Unit) =
    Button(label, onClick, Modifier.noTaps(!rememberAskReady()), ButtonVariant.Filled, ButtonSize.Lg, fill = true)

// The changed lines of one place in a file, under the file's path or the place.
internal class ReadPart(val title: String, val path: String, val lines: List<DiffLine>)

// A button at the end of a page.
internal class Answer(val label: String, val act: () -> Unit)

// `read` compares the texts of `of` and gives null when the change can't be read: then there is Retry and no `yes`.
internal class Change(val of: Any, val read: () -> List<ReadPart>?, val onRetry: () -> Unit = {})

// A whole change, compared off the main thread.
@Composable
internal fun ChangePage(
    name: String,
    chat: String,
    change: Change,
    onBack: () -> Unit,
    yes: Answer,
    no: Answer
) {
    var tries by remember { mutableIntStateOf(0) }
    val now by rememberUpdatedState(change)
    val parts by produceState<Result<List<ReadPart>?>?>(null, change.of, tries) {
        value = null
        value = Result.success(withContext(Dispatchers.Default) { now.read() })
    }
    val all = parts?.getOrNull()
    if (all != null) {
        WholeChange(name, chat, all, onBack, yes, no)
        return
    }
    FullScreen(name, chat, onBack) {
        Box(Modifier.weight(1f)) {
            if (parts == null) {
                Loading("Loading…", small = false)
            } else {
                FailedState("This change could not be loaded. ${yes.label} waits until you can read it.", {
                    change.onRetry()
                    tries++
                }, action = "Retry")
            }
        }
        if (parts != null) ButtonRow(Modifier.padding(vertical = Tokens.sp6)) { No(no, Modifier.weight(1f)) }
    }
}

@Composable
private fun No(no: Answer, modifier: Modifier = Modifier) =
    Button(no.label, no.act, modifier, size = ButtonSize.Lg, fill = true)

@Composable
private fun WholeChange(
    name: String,
    chat: String,
    all: List<ReadPart>,
    onBack: () -> Unit,
    yes: Answer,
    no: Answer
) {
    val wide = rememberScrollState()
    ReadPage(name, chat, onBack, foot = { at ->
        ButtonRow {
            No(no, Modifier.weight(1f))
            Box(Modifier.weight(1f)) {
                if (at.ended) EndButton(yes.label, yes.act) else Primary("Go to the end", at.toEnd)
            }
        }
    }) {
        all.forEachIndexed { i, part ->
            // Edits of one file stand under its path together.
            if (all.size > 1 && part.title != all.getOrNull(i - 1)?.title) {
                item { Text(part.title, Modifier.padding(vertical = Tokens.sp4), style = Mono, color = av.fgMuted) }
            }
            val lang = langOf(part.path)
            items(part.lines) { DiffCodeLine(it, lang, wrap = true, scroll = wide, gutter = Tokens.sp8) }
        }
    }
}
