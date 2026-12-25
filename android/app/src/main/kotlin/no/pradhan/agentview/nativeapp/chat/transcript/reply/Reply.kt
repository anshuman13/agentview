package no.pradhan.agentview.nativeapp.chat.transcript.reply

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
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
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.goOnFrom
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.work.useInMain
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberCopyText

// The newest reply shows Copy, Read aloud and a menu under it, and its text selects on a long press. An older one shows
// no buttons: a long press opens the same menu, with Select text.
@Composable
internal fun Reply(hub: Hub, chat: String, r: ReplyInfo, last: Boolean, text: @Composable () -> Unit) {
    var asking by remember { mutableStateOf<Item.User?>(null) }
    val rewind = r.rewind?.takeIf { !hub.readOnly }?.let { prompt -> { asking = prompt } }
    val mainOf by hub.shell.mainOf.collectAsStateWithLifecycle()
    val main = mainOf?.takeIf { r.answer }?.let { { text: String -> hub.useInMain(it, text) } }
    val more = @Composable { close: () -> Unit ->
        ReplyMenuItems(hub, chat, r, close, rewind)
        if (main != null && !last) {
            MenuItem("Use in main chat", "arrow-left", {
                close()
                main(r.text)
            })
        }
    }
    OlderReplyMenu(r, enabled = !last, more = more) {
        Column {
            if (last) text() else DisableSelection(text)
            if (last) ReplyButtons(r, main, more.takeIf { r.fork || rewind != null })
        }
    }
    asking?.let { GoBackSheet(hub, chat, it) { asking = null } }
}

@Composable
private fun ReplyButtons(r: ReplyInfo, main: ((String) -> Unit)?, more: (@Composable (() -> Unit) -> Unit)?) {
    val copyText = rememberCopyText()
    Row(Modifier.offset(x = -Tokens.sp6), verticalAlignment = Alignment.CenterVertically) {
        if (r.answer) {
            IconBtn("copy", "Copy", { copyText(r.text, "Reply") }, iconSize = Tokens.icon)
            IconBtn(readIcon(r), readLabel(r), { r.read() }, on = r.reading, iconSize = Tokens.icon)
        }
        if (more != null) MoreButton("Reply actions") { more(it) }
        main?.let { use -> Button("Use in main chat", { use(r.text) }, size = ButtonSize.Sm) }
    }
}

private fun readIcon(r: ReplyInfo) = if (r.reading) "debug-stop" else "unmute"
private fun readLabel(r: ReplyInfo) = if (r.reading) "Stop reading" else "Read aloud"

@Composable
private fun OlderReplyMenu(
    r: ReplyInfo,
    enabled: Boolean,
    more: @Composable (() -> Unit) -> Unit,
    content: @Composable () -> Unit
) {
    var menu by remember { mutableStateOf(false) }
    var select by remember { mutableStateOf(false) }
    val haptic = LocalHapticFeedback.current
    val open = {
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        menu = true
    }
    val press = Modifier.pointerInput(Unit) { detectTapGestures(onLongPress = { open() }) }.semantics {
        onLongClick("Reply actions") {
            open()
            true
        }
    }
    Box(if (enabled) press else Modifier) {
        content()
        Menu(menu, { menu = false }) {
            val close = { menu = false }
            more(close)
            if (r.answer) {
                MenuItem(readLabel(r), readIcon(r), {
                    close()
                    r.read()
                })
                MenuItem("Select text", "list-selection", {
                    close()
                    select = true
                })
            }
        }
    }
    // The sheet is its own window with its own selection, so its text selects.
    if (select) {
        Sheet({ select = false }, "Select text", full = false) { Text(r.text, style = Type.reading, color = av.fg) }
    }
}

// Copy, Go on and Go back in the order of the desktop's menu, each where the chat can do it.
@Composable
private fun ReplyMenuItems(hub: Hub, chat: String, r: ReplyInfo, close: () -> Unit, onRewind: (() -> Unit)?) {
    val copyText = rememberCopyText()
    if (r.answer) {
        MenuItem("Copy", "copy", {
            close()
            copyText(r.text, "Reply")
        })
    }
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
