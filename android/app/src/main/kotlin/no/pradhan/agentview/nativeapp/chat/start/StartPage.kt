package no.pradhan.agentview.nativeapp.chat.start

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.first
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.projects
import no.pradhan.agentview.nativeapp.app.hub.readNewInfo
import no.pradhan.agentview.nativeapp.app.hub.refreshWorkspace
import no.pradhan.agentview.nativeapp.app.hub.startNew
import no.pradhan.agentview.nativeapp.chat.composer.Attach
import no.pradhan.agentview.nativeapp.chat.composer.KeyboardImages
import no.pradhan.agentview.nativeapp.chat.composer.SendCircle
import no.pradhan.agentview.nativeapp.chat.composer.markLabel
import no.pradhan.agentview.nativeapp.chat.composer.rememberAttach
import no.pradhan.agentview.nativeapp.chat.composer.splitMarks
import no.pradhan.agentview.nativeapp.chat.transcript.UserBubble
import no.pradhan.agentview.nativeapp.chat.voice.Dictation
import no.pradhan.agentview.nativeapp.chat.voice.VoiceControl
import no.pradhan.agentview.nativeapp.chat.voice.rememberVoice
import no.pradhan.agentview.nativeapp.net.StartHow
import no.pradhan.agentview.nativeapp.sessions.folderName
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.CloseHeader
import no.pradhan.agentview.nativeapp.ui.InlineField
import no.pradhan.agentview.nativeapp.ui.LevelLine
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuEntries
import no.pradhan.agentview.nativeapp.ui.MenuEntry
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WorkArc
import no.pradhan.agentview.nativeapp.ui.av

private const val STOP_CORNER_PERCENT = 25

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
    var uploading by remember { mutableIntStateOf(0) }
    val attach = rememberAttach(hub, { uploading += it }) { hub.fresh.attach(it) }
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
            FileChips(f.marks, hub.fresh::detach)
            KeyboardImages(attach.image) {
                Words(f.text, asked) {
                    dictation.typed(it, it.length)
                    hub.fresh.type(it)
                }
            }
            StartRows(hub, f) { sheet = it }
        }
        StartBar(
            attach,
            uploading > 0,
            voice,
            onDictate = {
                dictation.begin(f.text)
                listen()
            },
            ready = f.text.isNotBlank() && uploading == 0,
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
        if (cwd == null) hub.projects(null).second.firstOrNull()?.let { hub.fresh.pick(it.key) }
    }
    LaunchedEffect(cwd, connected) { if (cwd != null) hub.readNewInfo(cwd) }
}

@Composable
private fun Words(words: String, asked: Int, onChange: (String) -> Unit) {
    val focus = remember { FocusRequester() }
    val window = LocalWindowInfo.current
    val keyboard = LocalSoftwareKeyboardController.current
    // The keyboard only comes for a window that has the focus.
    LaunchedEffect(asked) {
        snapshotFlow { window.isWindowFocused }.first { it }
        focus.requestFocus()
        keyboard?.show()
    }
    InlineField(
        words,
        onChange,
        Modifier.fillMaxWidth().heightIn(Tokens.scrollShort).padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
            .focusRequester(focus),
        placeholder = "What should it do?",
        style = Type.words,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FileChips(marks: List<String>, onRemove: (Int) -> Unit) {
    if (marks.isEmpty()) return
    FlowRow(
        Modifier.padding(horizontal = Tokens.listPad),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        marks.forEachIndexed { i, m ->
            Chip(
                markLabel(m),
                { onRemove(i) },
                icon = if (m.startsWith("[Image")) "file-media" else "file",
                trailingIcon = "close",
                trailingLabel = "Remove"
            )
        }
    }
}

@Composable
private fun NotStarted(why: String, onRetry: () -> Unit) = Row(
    Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4).fillMaxWidth()
        .clip(RoundedCornerShape(Tokens.radiusLg)).background(av.sunken)
        .padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
) {
    Text("Not started: $why. Your words are kept.", Modifier.weight(1f), style = Type.subheadline)
    Button("Retry", onRetry, size = ButtonSize.Sm)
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
    leading = { AvIcon(icon, null, Tokens.icon, tint = av.fg) },
    trailing = {
        OneLine(value, Modifier.widthIn(max = Tokens.menuMin), Type.meta, av.fgMuted, inRow = true)
        AvIcon("chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
    },
    onClick = onClick
)

@Composable
private fun StartBar(
    attach: Attach,
    uploading: Boolean,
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
        AddFiles(attach, uploading)
        PillIcon("mic", "Dictate", onDictate)
    }
    val on = Modifier.weight(1f)
    if (ready) {
        Button("Start", onStart, on, ButtonVariant.Filled)
    } else {
        Box(
            on.heightIn(min = Tokens.buttonMd).clip(RoundedCornerShape(Tokens.radiusPill)).background(av.sunken)
                .clickable(enabled = false, onClick = {}),
            contentAlignment = Alignment.Center
        ) { Text("Start", style = Type.body, color = av.fgMuted) }
    }
}

@Composable
private fun AddFiles(attach: Attach, uploading: Boolean) {
    var open by remember { mutableStateOf(false) }
    if (uploading) {
        Box(
            Modifier.width(Tokens.fab).semantics { contentDescription = "Uploading" },
            contentAlignment = Alignment.Center
        ) { WorkArc() }
        return
    }
    Box {
        PillIcon("add", "Add files", { open = true })
        Menu(open, { open = false }, keepKeyboard = true) {
            MenuEntries(
                listOf(
                    MenuEntry("Camera", "device-camera", run = attach.takePhoto),
                    MenuEntry("Photos", "file-media", run = attach.choosePhoto),
                    MenuEntry("Files", "file", run = attach.chooseFile)
                )
            ) { open = false }
        }
    }
}

@Composable
private fun PillIcon(icon: String, label: String, onClick: () -> Unit) {
    val shape = RoundedCornerShape(Tokens.radiusPill)
    Box(
        Modifier.size(Tokens.fab, Tokens.touch).clip(shape).border(BorderStroke(Tokens.hairline, av.borderCard), shape)
            .clickable(onClickLabel = label, onClick = onClick),
        contentAlignment = Alignment.Center
    ) { AvIcon(icon, label, Tokens.icon, tint = av.fg) }
}

// The chat with its first message, until the server has made it.
@Composable
private fun StartingChat(hub: Hub, words: String, onBack: () -> Unit) {
    val f by hub.fresh.state.collectAsStateWithLifecycle()
    val said = remember(words) { splitMarks(words) }
    val place = f.cwd?.let(::folderName)
    Column(Modifier.fillMaxSize()) {
        PageHeader("New chat", onBack, subtitle = {
            Text(listOfNotNull("Working", place).joinToString(" · "), style = Type.meta, color = av.fgMuted)
        })
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = Tokens.listPad),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp8)
        ) {
            UserBubble {
                Text(said.body, style = Type.body)
                said.marks.forEach { Text(markLabel(it), style = Type.meta, color = av.fgMuted) }
            }
            Text("Starting", style = Type.body, color = av.fgMuted)
        }
        NextWords(hub)
    }
}

// What you type here is in the chat's box once it is there.
@Composable
private fun NextWords(hub: Hub) {
    val typed by hub.fresh.typed.collectAsStateWithLifecycle()
    var stopped by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(Tokens.radiusLg)
    Row(
        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4).fillMaxWidth().clip(shape)
            .background(av.raised).border(BorderStroke(Tokens.hairline, av.border), shape)
            .padding(start = Tokens.sp6),
        verticalAlignment = Alignment.CenterVertically
    ) {
        InlineField(
            typed,
            { hub.fresh.typed.value = it },
            Modifier.weight(1f),
            placeholder = "Message this chat",
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
        )
        SendCircle("Stop", !stopped, {
            stopped = true
            hub.fresh.stop()
        }) {
            Box(Modifier.size(Tokens.sp6).background(av.bg, RoundedCornerShape(STOP_CORNER_PERCENT)))
        }
    }
}
