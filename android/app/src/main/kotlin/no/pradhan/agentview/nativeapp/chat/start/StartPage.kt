package no.pradhan.agentview.nativeapp.chat.start

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.CloseHeader
import io.github.anshuman13.tilework.Divider
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.InlineField
import io.github.anshuman13.tilework.LevelLine
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.Menu
import io.github.anshuman13.tilework.MenuEntries
import io.github.anshuman13.tilework.MenuEntry
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import kotlinx.coroutines.flow.first
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.projects
import no.pradhan.agentview.nativeapp.app.hub.readNewInfo
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.app.hub.startNew
import no.pradhan.agentview.nativeapp.chat.composer.Attach
import no.pradhan.agentview.nativeapp.chat.composer.FileList
import no.pradhan.agentview.nativeapp.chat.composer.KeyboardImages
import no.pradhan.agentview.nativeapp.chat.composer.NEW_BOX
import no.pradhan.agentview.nativeapp.chat.composer.NEXT_BOX
import no.pradhan.agentview.nativeapp.chat.composer.SendCircle
import no.pradhan.agentview.nativeapp.chat.composer.composerPlaceholder
import no.pradhan.agentview.nativeapp.chat.composer.holds
import no.pradhan.agentview.nativeapp.chat.composer.markLabel
import no.pradhan.agentview.nativeapp.chat.composer.rememberPicker
import no.pradhan.agentview.nativeapp.chat.composer.splitMarks
import no.pradhan.agentview.nativeapp.chat.transcript.UserBubble
import no.pradhan.agentview.nativeapp.chat.voice.Dictation
import no.pradhan.agentview.nativeapp.chat.voice.VoiceControl
import no.pradhan.agentview.nativeapp.chat.voice.rememberVoice
import no.pradhan.agentview.nativeapp.net.StartHow
import no.pradhan.agentview.nativeapp.sessions.folderName

private const val STOP_CORNER_PERCENT = 25
private const val ADD = "Add files"

internal enum class StartSheet { Project, Place, Way, More }

// A new chat: the words on top, and under them where it works and how it starts. Nothing is made before Start, and what
// is on the page stays when it closes.
@Composable
fun NewChatPage(hub: Hub, onBack: () -> Unit) {
    val starting by hub.fresh.starting.collectAsStateWithLifecycle()
    val words = starting
    if (words == null) StartForm(hub, onBack) else StartingChat(hub, words, onBack)
}

@Composable
private fun StartForm(hub: Hub, onBack: () -> Unit) {
    val f by hub.fresh.state.collectAsStateWithLifecycle()
    val asked by hub.fresh.asked.collectAsStateWithLifecycle()
    var sheet by rememberSaveable { mutableStateOf<StartSheet?>(null) }
    val held by hub.boxFiles.held.collectAsStateWithLifecycle()
    val files = hub.boxFiles.rows(NEW_BOX, f.marks, held)
    val attach = rememberPicker(hub) { hub.boxFiles.add(NEW_BOX, it) }
    val dictation = remember { Dictation() }
    val latest by rememberUpdatedState(f.text)
    val (voice, listen) = rememberVoice(Unit, { spoken, final ->
        dictation.apply(latest, latest.length, spoken, final)?.let { hub.fresh.type(it.first) }
    }, { hub.notify(it) })
    ProjectFacts(hub, f.cwd)
    Column(Modifier.fillMaxSize()) {
        CloseHeader("New chat", onBack, title = true)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            f.failed?.let { NotStarted(it, hub::startNew) }
            FileList(hub.boxFiles, NEW_BOX, files, Modifier.padding(start = Tokens.listPad, end = Tokens.sp2))
            KeyboardImages(attach.image) {
                Words(f.text, asked, calm = f.failed != null) {
                    dictation.typed(it, it.length)
                    hub.fresh.type(it)
                }
            }
            StartRows(hub, f) { sheet = it }
        }
        StartBar(
            attach,
            voice,
            onDictate = {
                dictation.begin(f.text)
                listen()
            },
            ready = f.text.isNotBlank() && !holds(files),
            onStart = { if (voice.listening) voice.stop { hub.startNew() } else hub.startNew() }
        )
    }
    sheet?.let { StartSheets(hub, f, it) { sheet = null } }
}

// Reads what the last chat of the project was like, again once connected: the app icon opens the page before that.
@Composable
private fun ProjectFacts(hub: Hub, cwd: String?) {
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val connected by hub.connected.collectAsStateWithLifecycle()
    LaunchedEffect(connected) { hub.refreshWorkspace() }
    LaunchedEffect(cwd, ws) {
        if (cwd == null) hub.projects().firstOrNull()?.let { hub.fresh.pick(it.cwd) }
    }
    LaunchedEffect(cwd, connected) { if (cwd != null) hub.readNewInfo(cwd) }
}

@Composable
private fun Words(words: String, asked: Int, calm: Boolean, onChange: (String) -> Unit) {
    val focus = remember { FocusRequester() }
    val window = LocalWindowInfo.current
    val keyboard = LocalSoftwareKeyboardController.current
    // The keyboard only comes for a window that has the focus, and not over the choices after a start that failed.
    LaunchedEffect(asked) {
        if (calm) return@LaunchedEffect
        snapshotFlow { window.isWindowFocused }.first { it }
        focus.requestFocus()
        keyboard?.show()
    }
    InlineField(
        words,
        onChange,
        "What should it do?",
        Modifier.fillMaxWidth().heightIn(Tokens.scrollShort).padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
            .focusRequester(focus),
        placeholder = "What should it do?",
        style = Type.lead,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
    )
}

@Composable
private fun NotStarted(why: String, onRetry: () -> Unit) = Row(
    Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4).fillMaxWidth()
        .clip(RoundedCornerShape(Tokens.radiusLg)).background(palette.sunken)
        .padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
) {
    Text("Not started: $why. Your words are kept.", Modifier.weight(1f), style = Type.subheadline)
    Button("Retry", onRetry, variant = ButtonVariant.Raised, size = ButtonSize.Sm)
}

@Composable
private fun StartRows(hub: Hub, f: Fresh, onSheet: (StartSheet) -> Unit) {
    val info by hub.fresh.info.collectAsStateWithLifecycle()
    val how = f.picked.over(info?.how ?: StartHow())
    val known = info != null
    ValueRow("folder", "Project", f.cwd?.let(::folderName).orEmpty()) { onSheet(StartSheet.Project) }
    // Some folders have no copies, such as one outside git.
    if (info?.copies != false) {
        ValueRow("git-branch", "Works", if (known) placeOf(how).label else "") { onSheet(StartSheet.Place) }
    }
    ValueRow("play", "Starts", wayOf(how).label) { onSheet(StartSheet.Way) }
    ValueRow("settings-gear", "More", if (known) moreValue(how) else "") { onSheet(StartSheet.More) }
}

@Composable
private fun ValueRow(icon: String, name: String, value: String, onClick: () -> Unit) = ListRow(
    name,
    leading = { TileworkIcon(icon, null, Tokens.icon, tint = palette.fg) },
    trailing = {
        OneLine(value, Modifier.widthIn(max = Tokens.menuMin), Type.meta, palette.fgMuted, inRow = true)
        TileworkIcon("chevron-right", null, Tokens.iconSm, tint = palette.fgMuted)
    },
    onClick = onClick
)

@Composable
private fun StartBar(
    attach: Attach,
    voice: VoiceControl,
    onDictate: () -> Unit,
    ready: Boolean,
    onStart: () -> Unit
) = Row(
    Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    if (voice.listening) {
        LevelLine({ voice.levels }, Modifier.weight(1f))
        PillIcon("debug-stop", "Stop dictation", voice::stop)
    } else {
        AddFiles(attach) { PillIcon("add", ADD, it) }
        PillIcon("mic", "Dictate", onDictate)
    }
    val on = Modifier.weight(1f)
    if (ready) {
        Button("Start", onStart, on, ButtonVariant.Filled)
    } else {
        Box(
            on.heightIn(min = Tokens.buttonMd).clip(RoundedCornerShape(Tokens.radiusPill)).background(palette.sunken)
                .clickable(enabled = false, onClick = {}),
            contentAlignment = Alignment.Center
        ) { Text("Start", style = Type.body, color = palette.fgMuted) }
    }
}

@Composable
private fun AddFiles(attach: Attach, face: @Composable (onClick: () -> Unit) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        face { open = true }
        Menu(open, { open = false }, keepKeyboard = true) {
            MenuEntries(
                listOf(
                    MenuEntry("Camera", "device-camera", onClick = attach.takePhoto),
                    MenuEntry("Photos", "file-media", onClick = attach.choosePhoto),
                    MenuEntry("Files", "file", onClick = attach.chooseFile)
                ),
                { open = false }
            )
        }
    }
}

@Composable
private fun PillIcon(icon: String, label: String, onClick: () -> Unit) {
    val shape = RoundedCornerShape(Tokens.radiusPill)
    Box(
        Modifier.size(Tokens.fab, Tokens.touch).clip(shape).background(palette.raised)
            .border(BorderStroke(Tokens.hairline, palette.borderCard), shape)
            .clickable(onClickLabel = label, onClick = onClick),
        contentAlignment = Alignment.Center
    ) { TileworkIcon(icon, label, Tokens.icon, tint = palette.fg) }
}

// The chat with its first message, until the server has made it.
@Composable
private fun StartingChat(hub: Hub, words: String, onBack: () -> Unit) {
    val f by hub.fresh.state.collectAsStateWithLifecycle()
    val said = remember(words) { splitMarks(words) }
    val place = f.cwd?.let(::folderName)
    Column(Modifier.fillMaxSize()) {
        PageHeader("New chat", onBack = onBack, subtitle = {
            Text(listOfNotNull("Working", place).joinToString(" · "), style = Type.meta, color = palette.fgMuted)
        })
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState())
                .padding(start = Tokens.listPad, end = Tokens.listPad, top = Tokens.sp6),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp8)
        ) {
            UserBubble {
                Text(said.body, style = Type.body)
                said.marks.forEach { Text(markLabel(it), style = Type.meta, color = palette.fgMuted) }
            }
            Text("Starting", style = Type.body, color = palette.fgMuted)
        }
        NextWords(hub)
    }
}

// What you write and add here is in the chat's box once it is there.
@Composable
private fun NextWords(hub: Hub) {
    val typed by hub.fresh.typed.collectAsStateWithLifecycle()
    val added by hub.fresh.added.collectAsStateWithLifecycle()
    val held by hub.boxFiles.held.collectAsStateWithLifecycle()
    val files = hub.boxFiles.rows(NEXT_BOX, added, held)
    val attach = rememberPicker(hub) { hub.boxFiles.add(NEXT_BOX, it) }
    LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { hub.fresh.covered.value = true }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { hub.fresh.covered.value = false }
    DisposableEffect(Unit) { onDispose { hub.fresh.covered.value = false } }
    // Round while it is one row, as the box of a chat.
    val one = typed.isEmpty() && files.isEmpty()
    val shape = RoundedCornerShape(if (one) Tokens.radiusPill else Tokens.radiusLg)
    Column(
        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4).fillMaxWidth().clip(shape)
            .background(palette.raised).border(BorderStroke(Tokens.hairline, palette.border), shape)
    ) {
        if (files.isNotEmpty()) {
            FileList(hub.boxFiles, NEXT_BOX, files, Modifier.padding(start = Tokens.sp6))
            Divider()
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            AddFiles(attach) { IconBtn("add", ADD, it) }
            Box(Modifier.weight(1f)) {
                KeyboardImages(attach.image) {
                    InlineField(
                        typed,
                        { hub.fresh.typed.value = it },
                        "Message",
                        Modifier.fillMaxWidth(),
                        placeholder = composerPlaceholder("running"),
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
                    )
                }
            }
            StopStart(hub)
        }
    }
}

@Composable
private fun StopStart(hub: Hub) {
    var stopped by remember { mutableStateOf(false) }
    SendCircle("Stop", !stopped, {
        stopped = true
        hub.fresh.stop()
    }) {
        Box(Modifier.size(Tokens.sp6).background(palette.bg, RoundedCornerShape(STOP_CORNER_PERCENT)))
    }
}
