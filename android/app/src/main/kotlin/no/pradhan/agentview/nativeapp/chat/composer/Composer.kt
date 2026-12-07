package no.pradhan.agentview.nativeapp.chat.composer

import android.speech.SpeechRecognizer
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import no.pradhan.agentview.nativeapp.app.BarEvent
import no.pradhan.agentview.nativeapp.app.BarState
import no.pradhan.agentview.nativeapp.app.barHidden
import no.pradhan.agentview.nativeapp.app.barState
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatFiles
import no.pradhan.agentview.nativeapp.app.hub.clearShells
import no.pradhan.agentview.nativeapp.app.hub.interrupt
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.app.hub.setDirs
import no.pradhan.agentview.nativeapp.app.hub.stopTask
import no.pradhan.agentview.nativeapp.app.hub.submit
import no.pradhan.agentview.nativeapp.chat.ShellRow
import no.pradhan.agentview.nativeapp.chat.shellRows
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.chat.transcript.shellText
import no.pradhan.agentview.nativeapp.chat.transcript.shellTokens
import no.pradhan.agentview.nativeapp.chat.voice.Dictation
import no.pradhan.agentview.nativeapp.chat.voice.VoiceButton
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.providerLabel
import no.pradhan.agentview.nativeapp.sessions.chatPlace
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Spinner
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.WordClamp
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberNow
import no.pradhan.agentview.nativeapp.ui.select

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Composer(hub: Hub, chatId: String, sessionId: String?, session: SessionInfo?, running: Boolean, waiting: Boolean) {
    val s = remember(chatId) { ComposerState(hub, chatId) }
    LaunchedEffect(chatId, sessionId) { if (sessionId != null) hub.setDraft(chatId, s.full) }
    val dictation = remember(chatId) { Dictation() }
    var sheet by remember { mutableStateOf<Picker?>(null) }
    var uploading by remember { mutableIntStateOf(0) }
    var multiline by remember(chatId) { mutableStateOf(false) }
    val trigger = commandTrigger(s.text.text, s.text.selection.end)
    val suggestions = rememberSuggestions(s, trigger, session)
    val prompts by hub.savedPrompts.items.collectAsStateWithLifecycle()
    val lastPrompt by hub.store.state.select { st -> st.events.lastOrNull { it.kind == "user" }?.id }
    val history = remember(chatId, lastPrompt, prompts) { buildHistory(hub.store.state.value.events, prompts) }
    val atEnd = s.text.selection.end == s.text.text.length
    val ghost = if (suggestions.isEmpty() && !s.text.text.startsWith("!") && atEnd) {
        ghostFor(
            s.text.text,
            history
        )
    } else {
        ""
    }
    val attach = rememberAttach(hub, { uploading += it }) { mark -> s.replaceMarks(s.marks + mark) }
    var bar by remember(chatId) {
        mutableStateOf(barState(BarState(), if (s.full.isEmpty()) BarEvent.TextEmpty else BarEvent.TextFilled))
    }
    val imeVisible = WindowInsets.isImeVisible
    LaunchedEffect(chatId) { hub.draftChanged.collect { if (it == chatId) s.reload() } }
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val window = LocalWindowInfo.current
    // Use again and Saved prompts tap in a sheet or menu window; focus waits until this window has it back.
    LaunchedEffect(chatId) {
        hub.composerFocus.collect {
            if (it != chatId) return@collect
            s.reload()
            snapshotFlow { window.isWindowFocused }.first { f -> f }
            runCatching {
                focus.requestFocus()
                keyboard?.show()
            }
        }
    }
    LaunchedEffect(imeVisible) { bar = barState(bar, if (imeVisible) BarEvent.KeyboardUp else BarEvent.KeyboardDown) }
    LaunchedEffect(s.full.isEmpty()) {
        bar = barState(bar, if (s.full.isEmpty()) BarEvent.TextEmpty else BarEvent.TextFilled)
    }
    LaunchedEffect(bar) { hub.shell.composing.value = barHidden(bar) }
    DisposableEffect(chatId) { onDispose { hub.shell.composing.value = false } }
    val c = av
    val canTalk = SpeechRecognizer.isRecognitionAvailable(LocalContext.current)
    val els by hub.elements.collectAsStateWithLifecycle()
    val shape = RoundedCornerShape(
        if (multiline || s.marks.isNotEmpty() || els.isNotEmpty()) Tokens.radiusLg else Tokens.radiusPill
    )
    Column(
        Modifier.fillMaxWidth().background(
            c.bg
        ).padding(start = Tokens.listPad, end = Tokens.listPad, top = Tokens.sp4, bottom = Tokens.sp2),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        if (suggestions.isNotEmpty()) {
            SuggestionList(suggestions) { sg ->
                val r = acceptSuggestion(s.text.text, trigger!!.start, s.text.selection.end, sg.insert)
                s.set(TextFieldValue(r.first, TextRange(r.second)))
            }
        } else if (ghost.isNotEmpty()) {
            GhostRow(s.text.text, ghost) {
                val next = s.text.text + ghost
                s.set(TextFieldValue(next, TextRange(next.length)))
            }
        }
        BackgroundShells(hub)
        StaleNote(hub)
        val asked by hub.store.state.select { st -> quickReplies(st.events) }
        if (asked.isNotEmpty() && !running && !waiting && s.full.isEmpty()) {
            FlowRow(
                Modifier.padding(horizontal = Tokens.sp2),
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
            ) {
                asked.forEach { t ->
                    Chip(t, {
                        s.set(TextFieldValue(t, TextRange(t.length)))
                        s.submit(false, uploading)
                    }, icon = if (t in QUICK_REPLIES) null else "reply")
                }
            }
        }
        Column(
            Modifier.fillMaxWidth().clip(
                shape
            ).background(c.raised).border(BorderStroke(Tokens.hairline, c.border), shape)
        ) {
            val dirs = session?.dirs.orEmpty()
            if (s.marks.isNotEmpty() || els.isNotEmpty() || dirs.isNotEmpty()) {
                FlowRow(
                    Modifier.padding(start = Tokens.sp4, end = Tokens.sp4, top = Tokens.sp4),
                    horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
                ) {
                    dirs.forEach { d ->
                        Chip(
                            dirName(d),
                            if (running || hub.readOnly) {
                                null
                            } else {
                                { hub.setDirs(dirs - d) }
                            },
                            icon = "folder",
                            trailingIcon = "close",
                            trailingLabel = "Remove folder"
                        )
                    }
                    ElementChips(hub, els)
                    s.marks.forEachIndexed { i, m ->
                        Chip(
                            markLabel(m),
                            {
                                s.replaceMarks(s.marks.filterIndexed { j, _ -> j != i })
                            },
                            icon = if (m.startsWith(
                                    "[Image"
                                )
                            ) {
                                "file-media"
                            } else {
                                "file"
                            },
                            trailingIcon = "close",
                            trailingLabel = "Remove"
                        )
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
                if (uploading > 0) {
                    Box(
                        Modifier.size(Tokens.touch).semantics {
                            contentDescription = "Uploading"
                        },
                        contentAlignment = Alignment.Center
                    ) { Spinner() }
                } else {
                    IconBtn("add", "Add", { sheet = Picker.Add })
                }
                KeyboardImages(attach.image) {
                    ComposerInput(
                        s,
                        composerPlaceholder(
                            providerLabel(session?.provider),
                            placeholderState(waiting, session?.compacting == true, running),
                            canTalk
                        ),
                        Modifier.weight(1f).focusRequester(focus).onFocusChanged {
                            bar = barState(bar, if (it.isFocused) BarEvent.Focus else BarEvent.Blur)
                        },
                        { multiline = it },
                    )
                }
                ComposerActions(hub, s, running, uploading, dictation, canTalk)
            }
        }
    }
    ComposerSheets(hub, s, uploading, session, sheet, attach) { sheet = it }
}

// Shell commands the agent left running in the background under "Running N", each with how long it has run and a Stop,
// then
// "Finished N"; every row opens to its command and output (web BackgroundShells.tsx).
@Composable
private fun BackgroundShells(hub: Hub) {
    val shells by hub.store.state.select { it.session?.shells.orEmpty() }
    if (shells.isEmpty()) return
    val now by rememberNow(shells.any { it.endedAt == null })
    val rows = shellRows(shells, now)
    var open by remember { mutableStateOf<String?>(null) }
    // While any task runs every row keeps a Stop-sized slot at its end, so times and chevrons line up.
    val slot = rows.running.isNotEmpty()

    @Composable fun ShellLine(t: ShellRow, stop: Boolean) {
        val expanded = open == t.toolUseId
        Row(
            Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clickable {
                open = if (expanded) null else t.toolUseId
            }.semantics {
                contentDescription = "${t.label}, ${t.time}"
            },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            AvIcon(if (t.failed) "error" else "terminal", tint = if (t.failed) av.err else av.fgMuted)
            Text(
                t.label,
                Modifier.weight(1f),
                style = Type.footnote,
                color = av.fg,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(t.time, style = Type.footnote, color = if (t.failed) av.err else av.fgMuted)
            AvIcon(
                "chevron-right",
                null,
                Tokens.icon,
                Modifier.rotate(if (expanded) CHEVRON_OPEN_DEG else 0f),
                tint = av.fgMuted
            )
            if (stop) {
                IconBtn("debug-stop", "Stop ${t.label}", {
                    hub.stopTask(t.toolUseId)
                }, enabled = !hub.readOnly, iconSize = Tokens.icon)
            } else if (slot) {
                Spacer(Modifier.width(Tokens.touch))
            }
        }
        if (expanded) {
            // The open output follows its end as a running command writes more.
            val scroll = rememberScrollState()
            LaunchedEffect(t.detail, scroll.maxValue) { scroll.scrollTo(scroll.maxValue) }
            val command = shells.firstOrNull { it.toolUseId == t.toolUseId }?.command.orEmpty()
            val head = "$ $command"
            val colored = command.isNotEmpty() && t.detail.startsWith(head)
            val cmdText = if (colored) shellText(remember(command) { shellTokens(command) }) else null
            Text(
                if (cmdText != null) {
                    buildAnnotatedString {
                        withStyle(SpanStyle(color = av.synOperator)) {
                            append("$ ")
                        }
                        append(cmdText)
                        append(t.detail.substring(head.length))
                    }
                } else {
                    androidx.compose.ui.text.AnnotatedString(t.detail)
                },
                Modifier.fillMaxWidth().heightIn(
                    max = Tokens.touch * 5
                ).clip(
                    RoundedCornerShape(Tokens.radiusSm)
                ).background(av.sunken).verticalScroll(scroll).padding(Tokens.sp4),
                style = Type.footnote.copy(fontFamily = FontFamily.Monospace),
                color = av.fg,
            )
        }
    }
    Column(Modifier.fillMaxWidth().semantics { contentDescription = "Background tasks" }) {
        if (rows.running.isNotEmpty()) {
            Text(
                "Running ${rows.running.size}",
                Modifier.padding(vertical = Tokens.sp2),
                style = Type.footnote,
                color = av.fgMuted
            )
        }
        rows.running.forEach { key(it.toolUseId) { ShellLine(it, true) } }
        if (rows.finished.isNotEmpty()) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("Finished ${rows.finished.size}", Modifier.weight(1f), style = Type.footnote, color = av.fgMuted)
                Button(
                    "Clear",
                    { hub.clearShells() },
                    variant = ButtonVariant.Plain,
                    size = ButtonSize.Sm,
                    enabled = !hub.readOnly
                )
            }
        }
        rows.finished.forEach { key(it.toolUseId) { ShellLine(it, false) } }
    }
}

// "No update for Ns" once the event stream has been quiet for 30 s; its own composable so the 5 s tick recomposes only
// it.
@Composable
private fun StaleNote(hub: Hub) {
    val stale = staleSeconds(hub)
    if (stale >= STALE_AFTER_S) {
        Text(
            "No update for ${stale}s",
            Modifier.padding(horizontal = Tokens.sp6),
            style = Type.footnote,
            color = av.fgMuted
        )
    }
}

// Seconds since the event stream last sent anything, checked every 5 s while the app is visible; 0 in the background.
@Composable
private fun staleSeconds(hub: Hub): Int {
    var stale by remember { mutableIntStateOf(0) }
    WhileStarted {
        try {
            while (true) {
                delay(STALE_CHECK_MS)
                val seen = hub.stream.lastSeen
                stale = if (seen > 0) ((System.currentTimeMillis() - seen) / MS_PER_SECOND).toInt() else 0
            }
        } finally { stale = 0 }
    }
    return stale
}

@Composable
private fun GhostRow(typed: String, ghost: String, onPick: () -> Unit) {
    val c = av
    val tail = (if (typed.length > TAIL_CHARS) "…" else "") + typed.takeLast(TAIL_CHARS)
    Row(
        Modifier.fillMaxWidth().heightIn(
            min = Tokens.touch
        ).clickable(onClickLabel = "Use this suggestion", onClick = onPick).padding(horizontal = Tokens.sp6),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    ) {
        AvIcon("arrow-right", null, Tokens.iconMd, tint = c.fgMuted)
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(color = c.fgMuted)) { append(tail) }
                withStyle(SpanStyle(color = c.fg, fontWeight = FontWeight.Bold)) { append(ghost) }
            },
            style = Type.body,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
private fun rememberSuggestions(s: ComposerState, trigger: Trigger?, session: SessionInfo?): List<Suggestion> {
    val key = trigger?.let { "${it.start}:${it.query}" } ?: ""
    LaunchedEffect(s.chatId, trigger?.file) {
        if (trigger?.file == true && s.files == null) {
            s.files = runCatching {
                s.hub.chatFiles(s.chatId)
            }.getOrDefault(emptyList())
        }
    }
    val chatQ = chatQuery(trigger)
    LaunchedEffect(chatQ != null) { if (chatQ != null) s.hub.refreshWorkspace() }
    val ws by s.hub.workspace.collectAsStateWithLifecycle()
    val files = s.files
    val ranked = remember(files, trigger?.query, trigger?.file) {
        if (trigger?.file == true && chatQ == null) rankFiles(files.orEmpty(), trigger.query) else emptyList()
    }
    return when {
        trigger == null || key == s.dismissed -> emptyList()
        chatQ != null -> rankChats(
            ws.saved.filter {
                it.sessionId != session?.sessionId
            },
            chatQ
        ).map { Suggestion(it.title, chatPlace(ws, it.cwd), "@chat:${it.sessionId}") }
        trigger.file -> ranked.map { f -> Suggestion(f.substringAfterLast('/'), f.substringBeforeLast('/', ""), "@$f") }
        else -> rankCommands(session?.commands ?: emptyList(), trigger.query).map {
            Suggestion("/${it.name}", it.description, "/${it.name}")
        }
    }
}

@Composable
private fun SuggestionList(suggestions: List<Suggestion>, onPick: (Suggestion) -> Unit) {
    val c = av
    val shape = RoundedCornerShape(Tokens.radiusLg)
    Column(
        Modifier.fillMaxWidth().heightIn(
            max = Tokens.imageMax
        ).clip(shape).background(c.raised).border(BorderStroke(Tokens.hairline, c.border), shape)
            .verticalScroll(rememberScrollState()).padding(Tokens.sp2),
    ) {
        for (s in suggestions) Column(
            Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clip(RoundedCornerShape(Tokens.radius)).clickable {
                onPick(s)
            }.padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
        ) {
            Text(s.label, style = Type.body.copy(fontFamily = FontFamily.Monospace), color = c.fg)
            if (s.detail.isNotEmpty()) {
                Text(
                    s.detail,
                    style = Type.footnote,
                    color = c.fgMuted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

@Composable
private fun ComposerInput(s: ComposerState, placeholder: String, modifier: Modifier, onMultiline: (Boolean) -> Unit) {
    val c = av
    BasicTextField(
        value = s.text,
        onValueChange = { s.set(it) },
        modifier = modifier.padding(vertical = Tokens.sp2),
        textStyle = Type.body.copy(color = c.fg),
        cursorBrush = SolidColor(c.accent),
        maxLines = 6,
        onTextLayout = { onMultiline(it.lineCount > 1) },
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        decorationBox = { inner ->
            Box(Modifier.heightIn(min = Tokens.touch - Tokens.sp4), contentAlignment = Alignment.CenterStart) {
                if (s.text.text.isEmpty()) {
                    WordClamp(
                        androidx.compose.ui.text.AnnotatedString(placeholder),
                        Type.body,
                        c.fgMuted,
                        1
                    )
                }
                inner()
            }
        },
    )
}

@Composable
private fun ComposerActions(
    hub: Hub,
    s: ComposerState,
    running: Boolean,
    uploading: Int,
    dictation: Dictation,
    canTalk: Boolean
) {
    val c = av
    val text = s.text
    val els by hub.elements.collectAsStateWithLifecycle()
    val typed = s.full.isNotBlank() || els.isNotEmpty()
    var talking by remember { mutableStateOf(false) }
    var dictating by remember { mutableStateOf(false) }
    val haptic = LocalHapticFeedback.current
    val fill = { spoken: String, final: Boolean ->
        dictation.apply(
            text.text,
            text.selection.end,
            spoken,
            final
        )?.let { (t, caret) -> s.set(TextFieldValue(t, TextRange(caret))) }
        Unit
    }
    if (!typed || dictating) VoiceButton(fill, { hub.notify(it) }, onListening = { dictating = it })
    val canSend = typed && uploading == 0
    when {
        talking || (canTalk && !typed && !running) -> VoiceButton(fill, {
            hub.notify(it)
        }, onSubmit = { s.submit(false, uploading, voice = true) }, onListening = { talking = it })
        running && !typed -> SendCircle("Stop", !hub.readOnly, hub::interrupt) {
            Box(Modifier.size(Tokens.sp6).background(c.bg, RoundedCornerShape(STOP_CORNER_PERCENT)))
        }
        else -> SendCircle(
            if (running) "Queue" else "Send",
            canSend,
            {
                haptic.performHapticFeedback(HapticFeedbackType.Confirm)
                s.submit(false, uploading)
            },
            if (running) {
                (
                    {
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        s.submit(true, uploading)
                    }
                    )
            } else {
                null
            }
        ) { AvIcon("arrow-up", null, Tokens.iconLg, tint = if (canSend) c.bg else c.fgFaint) }
    }
}

@Composable
private fun SendCircle(
    label: String,
    enabled: Boolean,
    onClick: () -> Unit,
    onLongClick: (() -> Unit)? = null,
    glyph: @Composable () -> Unit
) {
    Box(
        Modifier.size(Tokens.touch).semantics {
            contentDescription = label
        }.combinedClickable(
            enabled = enabled,
            onClickLabel = label,
            onLongClickLabel = onLongClick?.let {
                "Stop and send"
            },
            onLongClick = onLongClick,
            onClick = onClick
        ),
        contentAlignment = Alignment.Center
    ) {
        RoundFace(enabled, glyph)
    }
}

@Composable
internal fun RoundFace(enabled: Boolean = true, glyph: @Composable () -> Unit) {
    Box(
        Modifier.size(Tokens.sp20).clip(CircleShape).background(if (enabled) av.fg else av.hover),
        contentAlignment = Alignment.Center
    ) {
        glyph()
    }
}

private const val CHEVRON_OPEN_DEG = 90f
private const val STALE_AFTER_S = 30
private const val TAIL_CHARS = 12
private const val STOP_CORNER_PERCENT = 15
private const val STALE_CHECK_MS = 5_000L
private const val MS_PER_SECOND = 1000
