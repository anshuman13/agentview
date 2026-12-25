package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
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
import no.pradhan.agentview.nativeapp.ui.DiffLine
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SlotText
import no.pradhan.agentview.nativeapp.ui.Spinner
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.noTaps
import no.pradhan.agentview.nativeapp.workspace.DiffCodeLine
import no.pradhan.agentview.nativeapp.workspace.langOf

// What is read whole before it is allowed, over the whole screen. Back leaves it open. `foot` hears whether the last line
// was on screen, and has the way there.
@Composable
internal fun ReadPage(
    name: String,
    chat: String,
    onBack: () -> Unit,
    foot: @Composable (ended: Boolean, toEnd: () -> Unit) -> Unit,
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
            foot(ended) { scope.launch { list.scrollToItem(list.layoutInfo.totalItemsCount) } }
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
    Column(Modifier.fillMaxSize().background(av.bg).systemBarsPadding()) {
        PageHeader(name, onBack, subtitle = chat.takeIf { it.isNotEmpty() }?.let { { SlotText(it) } })
        content()
    }
}

// The main button at the foot, once it is another one than Go to the end. It takes no taps at first: a double tap must not
// allow.
@Composable
internal fun EndButton(label: String, onClick: () -> Unit) =
    Button(label, onClick, Modifier.noTaps(!rememberAskReady()), ButtonVariant.Filled, ButtonSize.Lg, fill = true)

// The changed lines of one place in a file, under the file's path or the place.
internal class ReadPart(val title: String, val path: String, val lines: List<DiffLine>)

// A whole change. `read` compares the texts of `of` off the main thread and gives null when the change can't be read: then
// there is Retry and no `yes`.
@Composable
internal fun ChangePage(
    name: String,
    chat: String,
    of: Any,
    read: () -> List<ReadPart>?,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    yes: String,
    onYes: () -> Unit,
    no: String,
    onNo: () -> Unit
) {
    var tries by remember { mutableStateOf(0) }
    val parts by produceState<Result<List<ReadPart>?>?>(null, of, tries) {
        value = null
        value = Result.success(withContext(Dispatchers.Default) { read() })
    }
    val deny = @Composable { modifier: Modifier -> Button(no, onNo, modifier, size = ButtonSize.Lg, fill = true) }
    val all = parts?.getOrNull()
    if (all == null) {
        FullScreen(name, chat, onBack) {
            Box(Modifier.weight(1f)) {
                if (parts == null) {
                    EmptyState("Loading…", small = false, action = { Spinner() })
                } else {
                    FailedState("This change could not be loaded. $yes waits until you can read it.", {
                        onRetry()
                        tries++
                    }, action = "Retry")
                }
            }
            if (parts != null) ButtonRow(Modifier.padding(vertical = Tokens.sp6)) { deny(Modifier.weight(1f)) }
        }
        return
    }
    val wide = rememberScrollState()
    ReadPage(name, chat, onBack, foot = { ended, toEnd ->
        ButtonRow {
            deny(Modifier.weight(1f))
            Box(Modifier.weight(1f)) { if (ended) EndButton(yes, onYes) else Primary("Go to the end", toEnd) }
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
