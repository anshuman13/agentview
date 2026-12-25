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
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.Layout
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
import androidx.compose.ui.unit.Constraints
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatFiles
import no.pradhan.agentview.nativeapp.app.hub.interrupt
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.app.hub.setDirs
import no.pradhan.agentview.nativeapp.app.hub.submit
import no.pradhan.agentview.nativeapp.chat.ChatPanels
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.chat.work.buildHint
import no.pradhan.agentview.nativeapp.chat.work.chatBuild
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.sessions.chatPlace
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.Spinner
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.aboveSnacks
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.workspace.fileMention

// waiting: an open request shows right over the box.
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun Composer(
    hub: Hub,
    chatId: String,
    sessionId: String?,
    session: SessionInfo?,
    running: Boolean,
    waiting: Boolean,
    panels: ChatPanels
) {
    val s = remember(chatId) { ComposerState(hub, chatId) }
    LaunchedEffect(chatId, sessionId) { if (sessionId != null) hub.setDraft(chatId, s.full) }
    val dictation = rememberComposerDictation(hub, s)
    var uploading by remember { mutableIntStateOf(0) }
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
    var focused by remember(chatId) { mutableStateOf(false) }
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
    val listening = dictation.voice.listening
    val c = av
    val canTalk = SpeechRecognizer.isRecognitionAvailable(LocalContext.current)
    val typing = (focused && imeVisible) || listening
    val empty = s.full.isEmpty() && uploading == 0 && !listening
    var wrote by remember(chatId, waiting) { mutableStateOf(false) }
    val away = boxAway(waiting, empty, typing, wrote)
    SideEffect {
        if (!empty) wrote = true
        if (away) focused = false
    }
    if (away) {
        Box(Modifier.padding(horizontal = Tokens.listPad)) { StaleNote(hub) }
        return
    }
    val open = typing || s.text.text.isNotEmpty()
    val shape = RoundedCornerShape(if (open || s.marks.isNotEmpty()) Tokens.radiusLg else Tokens.radiusPill)
    Column(
        Modifier.aboveSnacks(hub.shell.snackFloor).fillMaxWidth().background(
            c.bg
        ).padding(start = Tokens.listPad, end = Tokens.listPad, top = Tokens.sp4, bottom = Tokens.sp4),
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
        StaleNote(hub)
        Column(
            Modifier.fillMaxWidth().clip(
                shape
            ).background(c.raised).border(BorderStroke(Tokens.hairline, c.border), shape)
        ) {
            val dirs = session?.dirs.orEmpty()
            if (s.marks.isNotEmpty() || dirs.isNotEmpty()) {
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
            ComposerBox(
                open,
                add = {
                    when {
                        listening -> IconBtn("close", "Cancel dictation", dictation::cancel)
                        uploading > 0 -> Box(
                            Modifier.size(Tokens.touch).semantics { contentDescription = "Uploading" },
                            contentAlignment = Alignment.Center
                        ) { Spinner() }
                        else -> AddMenu(hub, chatId, session, attach, if (canTalk) dictation::talk else null) {
                            panels.composerSheet = Picker.Connectors
                        }
                    }
                },
                field = {
                    KeyboardImages(
                        if (session?.capabilities?.attachments == false) { _, _ -> } else attach.image
                    ) {
                        ComposerInput(
                            s,
                            rememberHint(hub, chatId, placeholderState(waiting, session?.compacting == true, running)),
                            Modifier.fillMaxWidth().focusRequester(focus).onFocusChanged {
                                focused = it.isFocused
                            },
                            dictation::typed,
                            typing
                        )
                    }
                },
                actions = {
                    if (listening) {
                        DictationControls(dictation, uploading)
                    } else {
                        ComposerActions(hub, s, running, uploading, open, if (canTalk) dictation::dictate else null)
                    }
                }
            )
        }
    }
}

// Why you denied, else the build's own hint, unless an answer or compacting goes first.
@Composable
private fun rememberHint(hub: Hub, chat: String, state: String): String {
    val build by hub.store.state.select(chat) { st -> chatBuild(st.runs, chat)?.let(::buildHint) }
    val denied by hub.denied.collectAsStateWithLifecycle()
    val open by hub.store.state.select { st -> st.pending.map { it.id } }
    if (asksWhy(denied[chat], open)) return composerPlaceholder("denied")
    return build?.takeIf { state == "idle" || state == "running" } ?: composerPlaceholder(state)
}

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
        trigger.file -> ranked.map { f ->
            Suggestion(f.substringAfterLast('/'), f.substringBeforeLast('/', ""), fileMention(f))
        }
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
                )
            }
        }
    }
}

// One row with the controls beside the text, or, when open, the text at full width over them. The field keeps its place
// in the composition, so it keeps the focus when the box opens.
@Composable
private fun ComposerBox(
    open: Boolean,
    add: @Composable () -> Unit,
    field: @Composable () -> Unit,
    actions: @Composable RowScope.() -> Unit
) {
    Layout({
        Box { add() }
        Box { field() }
        Row(verticalAlignment = Alignment.CenterVertically) { actions() }
    }, Modifier.fillMaxWidth()) { (addBox, fieldBox, actionsBox), limits ->
        val width = limits.maxWidth
        val left = addBox.measure(Constraints())
        val right = actionsBox.measure(Constraints(maxWidth = (width - left.width).coerceAtLeast(0)))
        val controls = maxOf(left.height, right.height)
        val (start, end) = Tokens.sp6.roundToPx().let { if (open) it to it else left.width to right.width }
        val text = fieldBox.measure(Constraints.fixedWidth((width - start - end).coerceAtLeast(0)))
        val top = if (open) text.height else 0
        val height = maxOf(text.height, top + controls)
        layout(width, height) {
            text.placeRelative(start, 0)
            left.placeRelative(0, height - controls)
            right.placeRelative(width - right.width, height - controls)
        }
    }
}

@Composable
private fun ComposerInput(
    s: ComposerState,
    placeholder: String,
    modifier: Modifier,
    onType: (TextFieldValue) -> Unit,
    typing: Boolean
) {
    val c = av
    BasicTextField(
        value = s.text,
        onValueChange = {
            onType(it)
            s.set(it)
        },
        modifier = modifier.padding(vertical = Tokens.sp2),
        textStyle = Type.body.copy(color = c.fg),
        cursorBrush = SolidColor(c.accent),
        maxLines = if (typing) TYPING_LINES else DRAFT_LINES,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        decorationBox = { inner ->
            Box(Modifier.heightIn(min = Tokens.touch - Tokens.sp4), contentAlignment = Alignment.CenterStart) {
                if (s.text.text.isEmpty()) {
                    Text(placeholder, style = Type.body, color = c.fgMuted)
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
    open: Boolean,
    onDictate: (() -> Unit)?
) {
    val c = av
    val typed = s.full.isNotBlank()
    val haptic = LocalHapticFeedback.current
    val stops = running && !typed
    // Beside Stop it comes with a tap on the box.
    onDictate?.takeIf { open || !stops }?.let { IconBtn("mic", "Dictate", it) }
    val canSend = typed && uploading == 0
    when {
        stops -> SendCircle("Stop", !hub.readOnly, hub::interrupt) {
            Box(Modifier.size(Tokens.sp6).background(c.bg, RoundedCornerShape(STOP_CORNER_PERCENT)))
        }
        // Empty and in one row there is nothing to send, so the text gets the space.
        typed || open || onDictate == null -> SendCircle(
            if (running) "Queue" else "Send",
            canSend,
            {
                haptic.performHapticFeedback(HapticFeedbackType.Confirm)
                s.submit(false, uploading)
            },
            {
                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                s.submit(true, uploading)
            }.takeIf { running && hub.store.state.value.session?.capabilities?.steering != false }
        ) { AvIcon("arrow-up", null, Tokens.iconLg, tint = if (canSend) c.bg else c.fgFaint) }
    }
}

@Composable
internal fun SendCircle(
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
private fun RoundFace(enabled: Boolean = true, glyph: @Composable () -> Unit) {
    Box(
        Modifier.size(Tokens.sp20).clip(CircleShape).background(if (enabled) av.fg else av.hover),
        contentAlignment = Alignment.Center
    ) {
        glyph()
    }
}

// How far the text grows while you type or dictate, and how much of a draft shows without the keyboard.
private const val TYPING_LINES = 6
private const val DRAFT_LINES = 2
private const val STALE_AFTER_S = 30
private const val TAIL_CHARS = 12
private const val STOP_CORNER_PERCENT = 15
private const val STALE_CHECK_MS = 5_000L
private const val MS_PER_SECOND = 1000
