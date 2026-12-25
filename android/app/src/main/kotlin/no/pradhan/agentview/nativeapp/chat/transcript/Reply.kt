package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.forkReply
import no.pradhan.agentview.nativeapp.app.hub.rewind
import no.pradhan.agentview.nativeapp.app.hub.rewindPreview
import no.pradhan.agentview.nativeapp.chat.work.useInMain
import no.pradhan.agentview.nativeapp.net.RewindPreview
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.Dialog
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberCopyText

private const val REWIND_TITLE_CHARS = 80
private const val GO_BACK_TITLE = "Go back to before this answer?"

// A turn's final reply and what can be done with it: `answer` when it can be copied and read, the prompt a rewind goes
// back to, and whether the chat can fork.
internal class ReplyInfo(
    val item: Item.Assistant,
    val answer: Boolean,
    val rewind: Item.User?,
    val fork: Boolean,
    val aloud: ReadAloud?
) {
    val text = item.text.trim()
    val reading get() = aloud?.reading == item.id
    fun read() = aloud?.toggle(item.id, text)
}

// The newest reply shows Copy, Read aloud and a menu under it, and its text selects on a long press. An older one shows
// no buttons: a long press opens the same menu, with Select text.
@Composable
internal fun Reply(hub: Hub, chat: String, r: ReplyInfo, last: Boolean, text: @Composable () -> Unit) {
    var asking by remember { mutableStateOf<RewindAsk?>(null) }
    val rewind = r.rewind?.let { prompt ->
        {
            asking = RewindAsk(prompt, replyBefore(hub.transcript.view.value.items, prompt.id))
        }
    }
    val mainOf by hub.shell.mainOf.collectAsStateWithLifecycle()
    val main = mainOf?.takeIf { r.answer }?.let { { text: String -> hub.useInMain(it, text) } }
    val more = @Composable { close: () -> Unit ->
        if (main != null && !last) {
            MenuItem("Use in main chat", "arrow-left", {
                close()
                main(r.text)
            })
        }
        ReplyMenuItems(hub, chat, r.item.id.takeIf { r.fork }, close, rewind)
    }
    OlderReplyMenu(r, enabled = !last, more = more) {
        Column {
            if (last) text() else DisableSelection(text)
            if (last) ReplyButtons(r, main, more.takeIf { r.fork || rewind != null })
        }
    }
    asking?.let { GoBackDialog(hub, chat, it) { asking = null } }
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
    val copyText = rememberCopyText()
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
            if (r.answer) {
                MenuItem("Copy", "copy", {
                    close()
                    copyText(r.text, "Reply")
                })
                MenuItem(readLabel(r), readIcon(r), {
                    close()
                    r.read()
                })
                MenuItem("Select text", "list-selection", {
                    close()
                    select = true
                })
            }
            more(close)
        }
    }
    // The sheet is its own window with its own selection, so its text selects.
    if (select) {
        Sheet({ select = false }, "Select text", full = false) { Text(r.text, style = Type.reading, color = av.fg) }
    }
}

// Fork, Ask on the side and Rewind files, each where the chat can do it.
@Composable
private fun ReplyMenuItems(hub: Hub, chat: String, fork: String?, close: () -> Unit, onRewind: (() -> Unit)?) {
    if (fork != null) {
        MenuItem("Fork from here", "repo-forked", {
            close()
            hub.forkReply(fork)
        })
        MenuItem("Ask on the side", "comment-discussion", {
            close()
            hub.askSide.value = chat
        })
    }
    if (onRewind != null) {
        MenuItem("Rewind files", "discard", {
            close()
            onRewind()
        })
    }
}

private class RewindAsk(val prompt: Item.User, val before: String?)

// Loads the files that change before it asks. Without that list there is only Retry and Cancel.
@Composable
private fun GoBackDialog(hub: Hub, chat: String, ask: RewindAsk, onDismiss: () -> Unit) {
    var tries by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var preview by remember { mutableStateOf<RewindPreview?>(null) }
    LaunchedEffect(tries) {
        loading = true
        preview = attempt { hub.rewindPreview(chat, ask.prompt.id) }.getOrNull()
        loading = false
    }
    val known = preview?.takeIf { !loading && goBack(it).allowed }
    if (known != null) return RewindDialog(hub, chat, ask, known, onDismiss)
    Dialog(
        GO_BACK_TITLE,
        onDismiss,
        detail = if (loading) "Looking up which files change" else goBack(preview).line,
        actions = {
            Button("Cancel", onDismiss)
            Button("Retry", { tries++ }, variant = ButtonVariant.Filled, enabled = !loading)
        }
    )
}

@Composable
private fun RewindDialog(hub: Hub, chat: String, ask: RewindAsk, preview: RewindPreview, onDismiss: () -> Unit) {
    val rewind = ask.prompt
    val before = ask.before
    var choice by remember { mutableStateOf("code") }
    val canFork = hub.store.state.value.session?.capabilities?.forkAt ?: true
    val plan = restorePlan(choice, canFork, before != null)
    val first = rewind.text.lineSequence().first().take(REWIND_TITLE_CHARS)
    ConfirmDialog(
        GO_BACK_TITLE,
        when {
            !plan.fork && preview.files.isNullOrEmpty() -> "Your message comes back into the box."
            !plan.fork ->
                "Puts every file the agent changed back to how it was before \"$first\" and puts that prompt back " +
                    "in the composer. Edits from later turns are undone too; the conversation stays."
            !plan.files ->
                "Opens a new chat from before \"$first\" with that prompt in its composer. " +
                    "Files stay as they are and this chat stays as it is."
            else ->
                "Puts every file the agent changed back to how it was before \"$first\" and opens a new chat from " +
                    "before that prompt with it in the composer. This chat stays as it is."
        },
        "Go back",
        {
            if (plan.files) hub.rewind(rewind.id)
            val from = before
            if (plan.fork && from != null) hub.forkReply(from, rewind.text) else hub.useAgain(chat, rewind.text)
        },
        onDismiss = onDismiss,
        extra = {
            Column {
                if (plan.choices.size > 1) {
                    plan.choices.forEach { c ->
                        ChoiceRow(
                            RESTORE_LABEL.getValue(
                                c
                            ),
                            checked = choice == c,
                            onClick = {
                                choice = c
                            }
                        )
                    }
                }
                if (plan.files) RewindFiles(preview)
            }
        },
    )
}

// The files a rewind will put back and the +/- total, or that there are none.
@Composable
private fun RewindFiles(p: RewindPreview) {
    val files = p.files.orEmpty()
    Column(Modifier.heightIn(max = Tokens.sp20 * 4.5f).verticalScroll(rememberScrollState())) {
        files.forEach { Text(it, style = Mono, color = av.fg) }
        val none = goBack(p).line
        if (none != null) {
            Text(none, style = Type.body, color = av.fg)
        } else {
            Text(
                buildAnnotatedString {
                    append(rewindTotal(files.size) + " ")
                    withStyle(SpanStyle(color = av.diffAdd)) { append("+${p.insertions}") }
                    append(" ")
                    withStyle(SpanStyle(color = av.diffDel)) { append("\u2212${p.deletions}") }
                },
                style = Type.footnote,
                color = av.fgMuted,
                modifier = Modifier.padding(top = Tokens.sp2)
            )
        }
        p.note?.let {
            Text(
                it,
                style = Type.footnote,
                color = av.fgMuted,
                modifier = Modifier.padding(top = Tokens.sp2)
            )
        }
    }
}
