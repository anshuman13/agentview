package no.pradhan.agentview.nativeapp.chat.transcript.reply

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.rememberCopyText
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.goOnFrom
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.work.useInMain
import no.pradhan.agentview.nativeapp.codex.memory.UsedItem
import no.pradhan.agentview.nativeapp.codex.memory.UsedMemories
import no.pradhan.agentview.nativeapp.codex.memory.rememberUsed

// The newest reply shows Copy, Read aloud and a menu under it, and its text selects on a long press. An older one shows
// no buttons: a long press opens the same menu, with Select text. The menu is a sheet from the bottom.
@Composable
internal fun Reply(hub: Hub, chat: String, r: ReplyInfo, last: Boolean, text: @Composable () -> Unit) {
    var asking by remember { mutableStateOf<Item.User?>(null) }
    var menu by remember { mutableStateOf(false) }
    var select by remember { mutableStateOf(false) }
    val rewind = r.rewind?.takeIf { !hub.readOnly }?.let { prompt -> { asking = prompt } }
    val mainOf by hub.shell.mainOf.collectAsStateWithLifecycle()
    val main = mainOf?.takeIf { r.answer }?.let { { text: String -> hub.useInMain(it, text) } }
    val open = { menu = true }
    val used = rememberUsed(hub, r.item.id)
    Column(if (last) Modifier else Modifier.opensOnHold(open)) {
        if (last) text() else DisableSelection(text)
        if (last) ReplyButtons(r, main, open.takeIf { r.fork || rewind != null || used.knew })
    }
    if (menu) {
        val close = { menu = false }
        Sheet(close, title = null, padded = false) {
            DisableSelection {
                ReplyMenuItems(hub, chat, r, close, rewind) { UsedItem(used, close) }
                if (!last) OlderReplyItems(r, main, close) { select = true }
            }
        }
    }
    // The sheet is its own window with its own selection, so its text selects.
    if (select) {
        Sheet(
            { select = false },
            "Select text",
            full = false
        ) { Text(r.text, style = Type.reading, color = palette.fg) }
    }
    asking?.let { GoBackSheet(hub, chat, it) { asking = null } }
    UsedMemories(hub, used)
}

@Composable
private fun ReplyButtons(r: ReplyInfo, main: ((String) -> Unit)?, onMore: (() -> Unit)?) {
    val copyText = rememberCopyText()
    Row(Modifier.offset(x = -Tokens.sp6), verticalAlignment = Alignment.CenterVertically) {
        if (r.answer) {
            IconBtn("copy", "Copy", { copyText(r.text, "Reply") }, iconSize = Tokens.icon)
            IconBtn(readIcon(r), readLabel(r), { r.read() }, on = r.reading, iconSize = Tokens.icon)
        }
        if (onMore != null) IconBtn("kebab-vertical", "Reply actions", onMore)
        main?.let { use -> Button("Use in main chat", { use(r.text) }, size = ButtonSize.Sm) }
    }
}

private fun readIcon(r: ReplyInfo) = if (r.reading) "debug-stop" else "unmute"
private fun readLabel(r: ReplyInfo) = if (r.reading) "Stop reading" else "Read aloud"

@Composable
private fun Modifier.opensOnHold(open: () -> Unit): Modifier {
    val haptic = LocalHapticFeedback.current
    val held = {
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        open()
    }
    return pointerInput(Unit) { detectTapGestures(onLongPress = { held() }) }.semantics {
        onLongClick("Reply actions") {
            held()
            true
        }
    }
}

// What the newest reply has as buttons under it.
@Composable
private fun OlderReplyItems(r: ReplyInfo, main: ((String) -> Unit)?, close: () -> Unit, onSelect: () -> Unit) {
    if (main != null) {
        MenuItem("Use in main chat", "arrow-left", {
            close()
            main(r.text)
        })
    }
    if (r.answer) {
        MenuItem(readLabel(r), readIcon(r), {
            close()
            r.read()
        })
        MenuItem("Select text", "list-selection", {
            close()
            onSelect()
        })
    }
}

// Copy, Go on and Go back in the order of the desktop's menu, each where the chat can do it.
@Composable
private fun ReplyMenuItems(
    hub: Hub,
    chat: String,
    r: ReplyInfo,
    close: () -> Unit,
    onRewind: (() -> Unit)?,
    used: @Composable () -> Unit
) {
    val copyText = rememberCopyText()
    if (r.answer) {
        MenuItem("Copy", "copy", {
            close()
            copyText(r.text, "Reply")
        })
    }
    used()
    if (r.fork) {
        MenuItem("Go on in a new chat", "git-branch", {
            close()
            hub.goOnFrom(r.item.id)
        })
    }
    if (onRewind != null) {
        MenuItem(GO_BACK, "discard", {
            close()
            onRewind()
        })
    }
    if (r.fork) {
        MenuItem("Ask on the side", "comment-discussion", {
            close()
            hub.askSide.value = chat
        })
    }
}
