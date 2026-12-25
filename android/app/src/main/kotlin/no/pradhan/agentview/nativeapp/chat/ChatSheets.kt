package no.pradhan.agentview.nativeapp.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.archive
import no.pradhan.agentview.nativeapp.app.hub.closeChat
import no.pradhan.agentview.nativeapp.app.hub.rename
import no.pradhan.agentview.nativeapp.codex.memory.MemorySheet
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.sessions.renameTitle
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.keepScrollInside
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import no.pradhan.agentview.nativeapp.workspace.FileScreen

@Composable
internal fun ChatSheets(
    hub: Hub,
    live: LiveChat,
    session: SessionInfo?,
    panels: ChatPanels,
    cwd: String,
    // Away from a chat that is archived or closed.
    onLeave: () -> Unit
) {
    val copyText = rememberCopyText()
    val sessionId = live.sessionId ?: session?.sessionId
    if (panels.tools) {
        Sheet(onDismiss = { panels.tools = false }, title = "Tools", padded = false, full = false) {
            val open = { panel: () -> Unit ->
                {
                    panels.tools = false
                    panel()
                }
            }
            Group {
                ListRow(
                    "Memory",
                    "Instruction and memory files",
                    onClick = open { panels.memory = true },
                    trailing = { Chevron() }
                )
                session?.resumeCommand?.let { command ->
                    Hairline()
                    ListRow(
                        "Continue in terminal",
                        "Copy the command that resumes this chat",
                        onClick = open {
                            copyText(command, "Command", "Stop this chat before resuming it in a terminal")
                        },
                        trailing = { Chevron() }
                    )
                }
            }
        }
    }
    if (panels.memory) MemorySheet(hub, cwd, session?.instructionFiles.orEmpty()) { panels.memory = false }
    panels.file?.let { f ->
        val close = { panels.file = null }
        val state by hub.store.state.collectAsStateWithLifecycle()
        val chat = fileChat(f, state.live, hub.pageChat)
        Sheet(
            close,
            "File",
            padded = false
        ) {
            Box(
                Modifier.height(sheetHeight()).keepScrollInside()
            ) { FileScreen(hub, f.path, close, line = f.line, chat = chat) }
        }
    }
    val leave by rememberUpdatedState(onLeave)
    when (panels.dialog) {
        "rename" -> RenameSheet(
            live.title,
            onSave = { hub.rename(sessionId!!, it) },
            onDismiss = { panels.dialog = null }
        )
        // At once: the line below the list has Undo.
        "archive" -> LaunchedEffect(Unit) {
            panels.dialog = null
            hub.archive(sessionId!!)
            leave()
        }
        "close" -> ConfirmDialog(
            "Close this chat?",
            "${live.title}\n\nThe agent is still working on it and will stop. The transcript is kept.",
            "Close",
            {
                hub.closeChat(live.id)
                onLeave()
            }
        ) { panels.dialog = null }
    }
}

@Composable
internal fun RenameSheet(current: String, onSave: (String) -> Unit, onDismiss: () -> Unit) {
    var field by remember { mutableStateOf(current) }
    val focus = remember { FocusRequester() }
    val save = {
        renameTitle(field, current)?.let(onSave)
        onDismiss()
    }
    LaunchedEffect(Unit) { focus.requestFocus() }
    Sheet(onDismiss, "Rename the chat", full = false) {
        Column(
            Modifier.imePadding().padding(vertical = Tokens.sp4),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
        ) {
            TextField(
                field,
                { if (it.length <= TITLE_MAX) field = it },
                Modifier.focusRequester(focus),
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { save() })
            )
            Button("Save", save, Modifier.fillMaxWidth(), variant = ButtonVariant.Filled)
        }
    }
}

private const val TITLE_MAX = 120

@Composable
internal fun sheetHeight() = LocalConfiguration.current.screenHeightDp.dp * SHEET_SHARE

private const val SHEET_SHARE = 0.8f
