package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatView
import no.pradhan.agentview.nativeapp.app.hub.command
import no.pradhan.agentview.nativeapp.app.hub.refreshUsage
import no.pradhan.agentview.nativeapp.app.hub.setAccount
import no.pradhan.agentview.nativeapp.app.hub.setChatTranscriptView
import no.pradhan.agentview.nativeapp.app.hub.setDirs
import no.pradhan.agentview.nativeapp.app.hub.setEffort
import no.pradhan.agentview.nativeapp.app.hub.setModel
import no.pradhan.agentview.nativeapp.app.hub.setOutputStyle
import no.pradhan.agentview.nativeapp.chat.CONTEXT_HIGH
import no.pradhan.agentview.nativeapp.chat.can
import no.pradhan.agentview.nativeapp.chat.effortChoices
import no.pradhan.agentview.nativeapp.chat.router.RouterPicker
import no.pradhan.agentview.nativeapp.chat.router.idOf
import no.pradhan.agentview.nativeapp.chat.router.modelName
import no.pradhan.agentview.nativeapp.chat.transcript.TRANSCRIPT_VIEWS
import no.pradhan.agentview.nativeapp.chat.transcript.VIEW_NOTE
import no.pradhan.agentview.nativeapp.net.Capabilities
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.menuModes
import no.pradhan.agentview.nativeapp.net.newestModels
import no.pradhan.agentview.nativeapp.ops.mcpToggleCmd
import no.pradhan.agentview.nativeapp.sessions.groupByRepo
import no.pradhan.agentview.nativeapp.sessions.newChatChoices
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.DotState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.PercentRing
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.StatusDot
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Toggle
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

private const val ROUTER_RUNTIME = "openrouter-native"

internal class Choice(val value: String, val label: String, val detail: String = "")

internal enum class Picker { Settings, Effort, Account, Style, View, Model, Context, Connectors, Folders }

// The rows of Chat settings that are about the chat itself.
internal class ChatActions(
    val name: String,
    // Null while the chat has no session to rename.
    val onRename: (() -> Unit)?,
    // The row that opens the Running sheet, "Agents \u00b7 3" or "Run", null when there is nothing to show.
    val work: String?,
    val onWork: () -> Unit,
    val onTools: () -> Unit,
    val onClose: () -> Unit
)

@Composable
internal fun ComposerSheets(
    hub: Hub,
    session: SessionInfo?,
    sheet: Picker?,
    chat: ChatActions,
    onSheet: (Picker?) -> Unit
) {
    when (sheet) {
        Picker.Context -> ContextSheet(hub, session, onSheet)
        Picker.Connectors -> ConnectorsSheet(hub, session, onSheet)
        Picker.Folders -> FoldersSheet(hub, session, onSheet)
        Picker.Settings -> ChatSettingsSheet(hub, session, chat, onSheet)
        Picker.Effort -> PickerSheet(
            "Select effort",
            effortChoices(
                session?.models.orEmpty(),
                session?.model
            ),
            session?.effort,
            {
                hub.setEffort(it)
            },
            EFFORT_NOTE
        ) { onSheet(null) }
        Picker.Style -> PickerSheet(
            "Output style",
            OUTPUT_STYLES.map { Choice(outputStyleValue(it), it) },
            outputStyleValue(outputStyleLabel(session?.outputStyle)),
            { hub.setOutputStyle(it) }
        ) { onSheet(null) }
        Picker.View -> PickerSheet(
            "Transcript view",
            TRANSCRIPT_VIEWS.map { (value, label) -> Choice(value, label, VIEW_NOTE[value].orEmpty()) },
            hub.chatView(),
            { hub.setChatTranscriptView(hub.store.wanted, it) }
        ) { onSheet(null) }
        Picker.Model -> Sheet({ onSheet(null) }, "Model", padded = false, onBack = { onSheet(Picker.Settings) }) {
            RouterPicker(hub, session?.model?.let(::idOf), {
                hub.setModel(it)
                onSheet(null)
            })
        }
        Picker.Account -> AccountSheet(hub, session) { onSheet(null) }
        null -> {}
    }
}

@Composable
private fun ConnectorsSheet(hub: Hub, session: SessionInfo?, onSheet: (Picker?) -> Unit) {
    val rows = composerConnectors(session?.mcp.orEmpty())
    val canEdit = session?.capabilities?.can("mcpEdit") != false && !hub.readOnly
    val dot = { tone: String ->
        when (tone) { "ok" -> DotState.Ok
            "bad" -> DotState.Bad
            "warn" -> DotState.Warn
            "wait" -> DotState.Busy
            else -> DotState.Faint }
    }
    Sheet({ onSheet(null) }, "Connectors", padded = false, full = false) {
        Group {
            rows.forEachIndexed { i, r ->
                if (i > 0) Hairline(lead = true)
                ListRow(
                    r.label,
                    r.note.takeIf {
                        r.on && it.isNotEmpty()
                    },
                    leading = {
                        StatusDot(
                            dot(r.tone)
                        )
                    },
                    toggle = Toggle(r.on, canEdit) { on -> hub.command(mcpToggleCmd(r.name, on)) }
                )
            }
        }
        Group {
            ListRow("Manage", leading = {
                AvIcon("settings-gear", null, Tokens.iconMd, tint = av.fgMuted)
            }, onClick = {
                onSheet(null)
                hub.link.value = DeepLink(page = "mcp")
            }, trailing = { Chevron() })
        }
    }
}

// The folders Claude may use besides the chat folder: the added ones to remove, then the repos to
// add.
@Composable
private fun FoldersSheet(hub: Hub, session: SessionInfo?, onSheet: (Picker?) -> Unit) {
    val dirs = session?.dirs.orEmpty()
    val chats by hub.store.state.select { it.live }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val choices = newChatChoices(groupByRepo(chats, ws), ws, session?.cwd).second.filter {
        it.key != null && it.key != session?.cwd && it.key !in dirs
    }
    val icon = { name: String -> @Composable { AvIcon(name, null, Tokens.iconMd, tint = av.fgMuted) } }
    val idle = session?.running != true && !hub.readOnly
    Sheet({ onSheet(null) }, "Add folder", padded = false, full = false, onBack = { onSheet(Picker.Settings) }) {
        if (dirs.isNotEmpty()) {
            SectionHeader("Added")
            Group {
                dirs.forEachIndexed { i, d ->
                    if (i > 0) Hairline(lead = true)
                    ListRow(
                        dirName(d),
                        d,
                        leading = icon("folder"),
                        onClick = if (idle) {
                            { hub.setDirs(dirs - d) }
                        } else {
                            null
                        },
                        trailing = { AvIcon("close", "Remove", Tokens.iconMd, tint = av.fgMuted) }
                    )
                }
            }
        }
        SectionHeader("Repos")
        Group {
            choices.forEachIndexed { i, r ->
                if (i > 0) Hairline(lead = true)
                ListRow(
                    r.name,
                    r.key,
                    leading = icon("folder"),
                    onClick = if (idle) {
                        {
                            hub.setDirs(dirs + r.key!!)
                            onSheet(null)
                        }
                    } else {
                        null
                    }
                )
            }
        }
    }
}

@Composable
private fun AccountSheet(hub: Hub, session: SessionInfo?, onDismiss: () -> Unit) {
    val current = session?.account ?: "main"
    PickerSheet(
        "Select Claude account",
        (session?.accounts?.ifEmpty { null } ?: listOf(current)).map {
            val usage = usageText(session?.usage).takeIf { u -> u.isNotEmpty() && it == current }
            Choice(it, ACCOUNT_LABEL[it] ?: it, listOfNotNull(ACCOUNT_NOTE[it], usage).joinToString(" · "))
        },
        current,
        { hub.setAccount(it) },
        onDismiss = onDismiss
    )
}

internal fun dirName(path: String) = path.trimEnd('/').substringAfterLast('/').ifEmpty { path }

@Composable
private fun ChatSettingsSheet(hub: Hub, session: SessionInfo?, chat: ChatActions, onSheet: (Picker?) -> Unit) {
    Sheet({ onSheet(null) }, "Chat settings", padded = false, full = false) {
        NameRow(chat) { onSheet(null) }
        ContextRow(session) { onSheet(Picker.Context) }
        // A chat whose folder is gone runs no more.
        if (session?.readOnly != true) {
            RouterRow(session) { onSheet(Picker.Model) }
            RunSettings(hub, session, onSheet)
        }
        ReadingRows(hub, session, onSheet)
        if (session?.readOnly != true) FolderRow(session) { onSheet(Picker.Folders) }
        ChatRows(chat) { onSheet(null) }
    }
}

// A chat of OpenRouter picks from its whole catalogue, for itself only.
@Composable
private fun RouterRow(session: SessionInfo?, onClick: () -> Unit) {
    if (session?.runtime != ROUTER_RUNTIME) return
    Group {
        ListRow(
            "Model",
            session.model?.let { modelName(idOf(it)) },
            onClick = onClick,
            trailing = { Chevron() }
        )
    }
}

@Composable
private fun NameRow(chat: ChatActions, close: () -> Unit) = Group {
    ListRow(
        "Name",
        chat.name,
        onClick = chat.onRename?.let { rename ->
            {
                close()
                rename()
            }
        },
        trailing = if (chat.onRename == null) null else ({ Chevron() })
    )
}

@Composable
private fun ChatRows(chat: ChatActions, close: () -> Unit) = Group {
    val then = { go: () -> Unit ->
        {
            close()
            go()
        }
    }
    chat.work?.let {
        ListRow(it, onClick = then(chat.onWork), trailing = { Chevron() })
        Hairline()
    }
    ListRow("Tools", onClick = then(chat.onTools), trailing = { Chevron() })
    Hairline()
    ListRow("Close chat", "Stops the agent. The chat stays in Sessions.", onClick = then(chat.onClose))
}

@Composable
private fun ColumnScope.RunSettings(hub: Hub, session: SessionInfo?, onSheet: (Picker?) -> Unit) {
    val account = session?.account ?: "main"
    val caps = session?.capabilities ?: Capabilities()
    val models = session?.models.orEmpty()
    val effort = session?.effort?.takeIf { caps.effort }
    SectionHeader("Run")
    val review = session?.review == true
    val modes = menuModes(session?.provider, session?.permissionMode ?: "default", review)
    Group {
        modes.list.forEachIndexed { i, m ->
            if (i > 0) Hairline()
            ChoiceRow(m.label, m.detail, checked = m.value == modes.checked, onClick = {
                hub.pickMode(session?.permissionMode ?: "default", review, m.value)
                onSheet(null)
            })
        }
    }
    if (models.isNotEmpty()) {
        val current = modelRow(models, session?.model)
        var all by remember { mutableStateOf(false) }
        val newest = newestModels(models, current)
        Group {
            (if (all) models else newest).forEachIndexed { i, m ->
                if (i > 0) Hairline()
                ChoiceRow(
                    m.displayName.ifBlank {
                        m.value
                    },
                    m.description,
                    onClick = {
                        hub.setModel(m.value)
                        onSheet(null)
                    },
                    checked = m.value == current
                )
            }
            if (!all && newest.size < models.size) {
                Hairline()
                ListRow(
                    "Older models",
                    "${models.size - newest.size} more",
                    onClick = { all = true },
                    trailing = { Chevron() }
                )
            }
        }
    }
    val showAccount = (session?.accounts?.size ?: 0) > 1 || account != "main"
    if (showAccount || effort != null) {
        Group {
            effort?.let {
                ListRow(
                    "Effort",
                    EFFORT_LABEL[it] ?: it,
                    onClick = { onSheet(Picker.Effort) },
                    trailing = { Chevron() }
                )
            }
            if (showAccount) {
                if (effort != null) Hairline()
                ListRow("Account", ACCOUNT_LABEL[account] ?: account, onClick = {
                    hub.refreshUsage()
                    onSheet(Picker.Account)
                }, trailing = { Chevron() })
            }
        }
    }
}

@Composable
private fun ContextRow(session: SessionInfo?, onClick: () -> Unit) {
    val pct = contextPercent(session?.context, session?.contextWindow)
    val usage = session?.usage?.takeIf(::usageHigh)
    if (pct == null && usage == null) return
    Group {
        pct?.let {
            ListRow(
                "Context",
                "$it% used",
                onClick = onClick,
                trailing = {
                    PercentRing(it, if (it >= CONTEXT_HIGH) av.warn else av.primary)
                    Chevron()
                }
            )
        }
        if (pct != null && usage != null) Hairline()
        usage?.let { ListRow("Plan usage", usageText(it)) }
    }
}

@Composable
private fun FolderRow(session: SessionInfo?, onClick: () -> Unit) {
    if (session?.capabilities?.can("addDir") == false) return
    val added = session?.dirs.orEmpty().size
    Group {
        ListRow("Add folder", if (added > 0) "$added added" else null, onClick = onClick, trailing = { Chevron() })
    }
}

// How this chat writes and shows its replies: Claude's output style, and the view that wins over the one in Settings.
@Composable
private fun ReadingRows(hub: Hub, session: SessionInfo?, onSheet: (Picker?) -> Unit) {
    val view = hub.chatView()
    Group {
        if (session?.provider != "codex") {
            ListRow(
                "Output style",
                outputStyleLabel(session?.outputStyle),
                onClick = { onSheet(Picker.Style) },
                trailing = { Chevron() }
            )
            Hairline()
        }
        ListRow(
            "Transcript view",
            TRANSCRIPT_VIEWS.first { it.first == view }.second,
            onClick = { onSheet(Picker.View) },
            trailing = { Chevron() }
        )
    }
}

@Composable
private fun PickerSheet(
    title: String,
    items: List<Choice>,
    current: String?,
    onPick: (String) -> Unit,
    note: String? = null,
    onDismiss: () -> Unit
) {
    Sheet(onDismiss, title, padded = false, full = false) {
        note?.let {
            Text(
                it,
                style = Type.meta,
                color = av.fgMuted,
                modifier = Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
            )
        }
        Group {
            items.forEachIndexed { i, c ->
                if (i > 0) Hairline()
                ChoiceRow(c.label, c.detail, checked = c.value == current, onClick = {
                    onPick(c.value)
                    onDismiss()
                })
            }
        }
    }
}
