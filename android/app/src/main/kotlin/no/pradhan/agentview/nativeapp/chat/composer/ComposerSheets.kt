package no.pradhan.agentview.nativeapp.chat.composer

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatView
import no.pradhan.agentview.nativeapp.app.hub.command
import no.pradhan.agentview.nativeapp.app.hub.loadContextUsage
import no.pradhan.agentview.nativeapp.app.hub.refreshUsage
import no.pradhan.agentview.nativeapp.app.hub.setAccount
import no.pradhan.agentview.nativeapp.app.hub.setChatTranscriptView
import no.pradhan.agentview.nativeapp.app.hub.setDirs
import no.pradhan.agentview.nativeapp.app.hub.setEffort
import no.pradhan.agentview.nativeapp.app.hub.setMode
import no.pradhan.agentview.nativeapp.app.hub.setModel
import no.pradhan.agentview.nativeapp.app.hub.setOutputStyle
import no.pradhan.agentview.nativeapp.app.hub.setReview
import no.pradhan.agentview.nativeapp.app.hub.submit
import no.pradhan.agentview.nativeapp.chat.can
import no.pradhan.agentview.nativeapp.chat.effortChoices
import no.pradhan.agentview.nativeapp.chat.transcript.TRANSCRIPT_VIEWS
import no.pradhan.agentview.nativeapp.chat.transcript.VIEW_NOTE
import no.pradhan.agentview.nativeapp.chat.transcript.gap
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.net.Capabilities
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.menuModes
import no.pradhan.agentview.nativeapp.net.modeSteps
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
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.StatusDot
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Toggle
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

internal class Choice(val value: String, val label: String, val detail: String = "")

internal enum class Picker { Add, Settings, Effort, Account, Style, View, Context, Ring, Connectors, Folders }

@Composable
internal fun ComposerSheets(
    hub: Hub,
    s: ComposerState,
    session: SessionInfo?,
    sheet: Picker?,
    attach: Attach,
    onSheet: (Picker?) -> Unit
) {
    when (sheet) {
        Picker.Add -> AddSheet(session, attach, { hub.askSide.value = hub.store.wanted }, onSheet)
        Picker.Context -> ContextSheet(s, session, { onSheet(Picker.Add) }, onSheet)
        // The header's ring opens it over the chat, so Back closes it.
        Picker.Ring -> ContextSheet(s, session, null, onSheet)
        Picker.Connectors -> ConnectorsSheet(hub, session, onSheet)
        Picker.Folders -> FoldersSheet(hub, session, onSheet)
        Picker.Settings -> ChatSettingsSheet(hub, session, onSheet)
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
        Picker.Account -> PickerSheet(
            "Select Claude account",
            (
                session?.accounts?.ifEmpty {
                    null
                } ?: listOf(session?.account ?: "main")
                ).map {
                Choice(
                    it,
                    ACCOUNT_LABEL[it] ?: it,
                    listOfNotNull(
                        ACCOUNT_NOTE[it],
                        usageText(session?.usage).ifEmpty {
                            null
                        }?.takeIf { _ -> it == (session?.account ?: "main") }
                    ).joinToString(" · ")
                )
            },
            session?.account ?: "main",
            { hub.setAccount(it) }
        ) { onSheet(null) }
        null -> {}
    }
}

@Composable
private fun AddSheet(
    session: SessionInfo?,
    attach: Attach,
    onSide: () -> Unit,
    onSheet: (Picker?) -> Unit
) {
    val c = av
    val pct = contextPercent(session?.context, session?.contextWindow)
    val icon = { name: String -> @Composable { AvIcon(name, null, Tokens.iconMd, tint = c.fgMuted) } }
    val settings =
        settingsLabel(
            modelName(session),
            session?.effort,
            session?.capabilities?.effort ?: true,
            session?.provider,
            session?.permissionMode ?: "default",
            session?.review == true
        )
    Sheet({ onSheet(null) }, "Add", padded = false, full = false) {
        Group {
            if (session?.capabilities?.attachments != false) {
                ListRow("Photo", leading = icon("file-media"), onClick = {
                    onSheet(null)
                    attach.choosePhoto()
                })
                Hairline(lead = true)
                ListRow("Take photo", leading = icon("device-camera"), onClick = {
                    onSheet(null)
                    attach.takePhoto()
                })
                Hairline(lead = true)
                ListRow("Choose file", leading = icon("file"), onClick = {
                    onSheet(null)
                    attach.chooseFile()
                })
                Hairline(lead = true)
            }
            SideRow(session, icon) {
                onSheet(null)
                onSide()
            }
            ListRow("Chat settings", settings, leading = icon("settings-gear"), onClick = {
                onSheet(Picker.Settings)
            }, trailing = { Chevron() })
            if (pct != null) {
                Hairline(lead = true)
                ListRow("Context", "$pct% context", leading = icon("pulse"), onClick = {
                    onSheet(Picker.Context)
                }, trailing = { Chevron() })
            }
            val conns = composerConnectors(session?.mcp.orEmpty())
            if (conns.isNotEmpty() && session?.capabilities?.can("mcp") != false) {
                Hairline(lead = true)
                ListRow("Connectors", "${conns.count { it.on }} on", leading = icon("plug"), onClick = {
                    onSheet(Picker.Connectors)
                }, trailing = { Chevron() })
            }
            if (session?.capabilities?.can("addDir") != false) {
                Hairline(lead = true)
                ListRow(
                    "Add folder",
                    session?.dirs?.size?.takeIf {
                        it > 0
                    }?.let { "$it added" },
                    leading = icon(
                        "folder"
                    ),
                    onClick = { onSheet(Picker.Folders) },
                    trailing = { Chevron() }
                )
            }
        }
    }
}

@Composable
private fun SideRow(session: SessionInfo?, icon: (String) -> @Composable () -> Unit, onClick: () -> Unit) {
    if (session?.capabilities?.forkAt == false) return
    ListRow(
        "Ask on the side",
        "A copy of this chat answers",
        leading = icon("comment-discussion"),
        onClick = onClick
    )
    Hairline(lead = true)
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
    Sheet({ onSheet(null) }, "Connectors", padded = false, full = false, onBack = { onSheet(Picker.Add) }) {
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
    Sheet({ onSheet(null) }, "Add folder", padded = false, full = false, onBack = { onSheet(Picker.Add) }) {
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

internal fun dirName(path: String) = path.trimEnd('/').substringAfterLast('/').ifEmpty { path }

@Composable
private fun ChatSettingsSheet(hub: Hub, session: SessionInfo?, onSheet: (Picker?) -> Unit) {
    val c = av
    Sheet({ onSheet(null) }, "Chat settings", padded = false, full = false) {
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
                    val (mode, reviewOn) = modeSteps(session?.permissionMode ?: "default", review, m.value)
                    mode?.let { hub.setMode(it) }
                    reviewOn?.let { hub.setReview(it) }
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
        ReadingRows(hub, session, onSheet)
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

@Composable
private fun ContextSheet(
    s: ComposerState,
    session: SessionInfo?,
    onBack: (() -> Unit)?,
    onSheet: (Picker?) -> Unit
) {
    val c = av
    val rowsToo = session?.capabilities?.can("contextUsage") ?: false
    LaunchedEffect(rowsToo) { if (rowsToo) s.hub.loadContextUsage() }
    val panel = contextPanel(if (rowsToo) session?.contextUsage else null, session?.context, session?.contextWindow)
        ?: return
    val charts = listOf(c.chart1, c.chart2, c.chart3, c.chart4, c.chart5, c.chart6)
    val tone = { r: ContextRow ->
        r.tone?.let {
            charts[it % charts.size]
        } ?: if (r.kind == "buffer") c.fgMuted else c.border
    }
    val swatch = { color: Color ->
        @Composable {
            Box(Modifier.size(Tokens.gapXs * SWATCH_STEPS).background(color, RoundedCornerShape(Tokens.gapXs)))
        }
    }
    Sheet({ onSheet(null) }, "Context", padded = false, full = false, onBack = onBack) {
        Group {
            ListRow(panel.used.ifEmpty { panel.amount }, panel.amount.takeIf { panel.used.isNotEmpty() }, below = {
                Row(
                    Modifier.fillMaxWidth().padding(
                        top = Tokens.sp2
                    ).height(Tokens.sp2).clip(RoundedCornerShape(Tokens.gapXs)).background(c.border)
                ) {
                    if (panel.rows.isEmpty()) {
                        Box(
                            Modifier.fillMaxWidth(panel.fill.toFloat()).fillMaxHeight().background(c.accentFill)
                        )
                    }
                    val used = panel.rows.filter { it.kind == "used" }
                    val buffer = panel.rows.filter { it.kind == "buffer" }
                    used.forEach { r ->
                        Box(
                            Modifier.weight(r.part.toFloat().coerceAtLeast(MIN_PART))
                                .fillMaxHeight()
                                .background(tone(r))
                        )
                    }
                    val rest = 1f - (used + buffer).sumOf { it.part }.toFloat()
                    if (panel.rows.isNotEmpty() && rest > 0f) Spacer(Modifier.weight(rest))
                    buffer.forEach { r ->
                        Box(
                            Modifier.weight(r.part.toFloat().coerceAtLeast(MIN_PART))
                                .fillMaxHeight()
                                .background(tone(r))
                        )
                    }
                }
            })
            if (rowsToo && session?.contextUsage == null) {
                Hairline()
                ListRow("Reading the breakdown…", muted = true)
            }
            panel.rows.forEach { r ->
                Hairline(lead = !r.gap)
                ListRow(r.name, leading = swatch(tone(r)), trailing = {
                    Text("${r.tokens}  ${r.share}", style = Type.body, color = c.fgMuted)
                }, compact = true)
            }
        }
        val compacting = session?.compacting == true
        val running = session?.running == true
        val idle = !compacting && !running && !s.hub.readOnly
        Group {
            ListRow(
                "Compact now",
                when { compacting -> "Compacting…"
                    running -> "Compacts when this turn ends"
                    else -> null },
                muted = !idle,
                onClick = if (idle) {
                    (
                        {
                            onSheet(null)
                            s.hub.submit("/compact", false) {}
                        }
                        )
                } else {
                    null
                }
            )
        }
    }
}

private const val SWATCH_STEPS = 5
private const val MIN_PART = 0.0001f
