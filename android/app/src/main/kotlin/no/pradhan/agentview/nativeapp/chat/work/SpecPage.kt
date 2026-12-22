package no.pradhan.agentview.nativeapp.chat.work

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.designAct
import no.pradhan.agentview.nativeapp.app.hub.post
import no.pradhan.agentview.nativeapp.app.hub.readFile
import no.pradhan.agentview.nativeapp.app.hub.showDesign
import no.pradhan.agentview.nativeapp.chat.composer.planFeedback
import no.pradhan.agentview.nativeapp.chat.composer.planParagraphs
import no.pradhan.agentview.nativeapp.chat.composer.planQuote
import no.pradhan.agentview.nativeapp.chat.design.offersDesign
import no.pradhan.agentview.nativeapp.chat.design.startLabel
import no.pradhan.agentview.nativeapp.codex.autopilot.BUILD_APPROVE
import no.pradhan.agentview.nativeapp.codex.autopilot.asksDesign
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.pathAct
import no.pradhan.agentview.nativeapp.net.promptCmd
import no.pradhan.agentview.nativeapp.net.runCmd
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.aboveSnacks
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.workspace.CommentSheet
import no.pradhan.agentview.nativeapp.workspace.FileData
import java.util.UUID

// A build's spec to read and approve: a tap on a paragraph adds a comment, Send comments goes to the build's chat, and
// Build all starts it. Comments go by the paragraph's text, so they stay when the spec changes meanwhile.
@Composable
internal fun SpecPage(hub: Hub, path: String, chat: String, onBack: () -> Unit) {
    val run by hub.store.state.select(chat) { buildRun(it.runs, chat) }
    val live by hub.store.state.select(chat) { st -> st.live.firstOrNull { it.id == chat } }
    // Read again after each turn of the build, which may have changed it.
    val (load, reload) = rememberLoad(path, chat, run?.progress, live?.running) { hub.readFile(path, chat) }
    LaunchedEffect(hub, path) { hub.fileChanged.collect { if (path.endsWith(it)) reload() } }
    var shown by rememberSaveable(path) { mutableStateOf<String?>(null) }
    LaunchedEffect(load.data) { load.data?.takeIf { it.error == null }?.let { shown = it.content } }
    var notes by rememberSaveable(path) { mutableStateOf(mapOf<String, String>()) }
    var editing by rememberSaveable(path) { mutableStateOf<String?>(null) }
    val back = rememberGuardedBack(notes.size, onBack)
    Column(Modifier.fillMaxSize()) {
        PageHeader(path.substringAfterLast('/').removeSuffix(".md"), back)
        Hairline()
        SpecText(shown, load, notes, { editing = it }, Modifier.weight(1f))
        SpecFoot(hub, live?.id, run, notes.size, onBack) {
            hub.sendNotes(path, chat, live?.running == true, notes) { notes = emptyMap() }
        }
    }
    editing?.let { p ->
        CommentSheet(
            "Comment on the spec",
            planQuote(p),
            onSend = { notes = notes + (p to it.trim()) },
            onDismiss = { editing = null },
            initial = notes[p].orEmpty(),
            sendLabel = "Add comment",
            onRemove = if (p in notes) ({ notes = notes - p }) else null
        )
    }
}

private fun Hub.sendNotes(
    path: String,
    chat: String,
    running: Boolean,
    notes: Map<String, String>,
    onSent: () -> Unit
) {
    val text = planFeedback(notes.keys.toList(), notes.values.withIndex().associate { it.index to it.value }, path)
    post(promptCmd(text, running, UUID.randomUUID().toString()), chat) { sent ->
        if (sent) {
            onSent()
            notify("Comments sent to the build")
        }
    }
}

// Back asks first while there are comments that were not sent.
@Composable
private fun rememberGuardedBack(notes: Int, onBack: () -> Unit): () -> Unit {
    var leaving by remember { mutableStateOf(false) }
    val back = { if (notes == 0) onBack() else leaving = true }
    BackHandler(onBack = back)
    if (leaving) {
        ConfirmDialog("Discard comments?", "${plural(notes, "comment")} not sent.", "Discard", onBack) {
            leaving = false
        }
    }
    return back
}

@Composable
private fun SpecText(
    text: String?,
    load: Loaded<FileData>,
    notes: Map<String, String>,
    onEdit: (String) -> Unit,
    modifier: Modifier = Modifier
) = Box(modifier.fillMaxWidth()) {
    val failed = load.error.isNotEmpty() || load.data?.error != null
    when {
        text != null -> Paragraphs(text, notes, onEdit)
        failed -> EmptyState(load.error.ifEmpty { "This spec could not be read" })
        else -> Loading("Loading the spec")
    }
}

private val OPEN_BOX = Regex("""^(\s*[-*+]) \[ ]""", RegexOption.MULTILINE)
private val DONE_BOX = Regex("""^(\s*[-*+]) \[[xX]]""", RegexOption.MULTILINE)

private fun withBoxes(paragraph: String) = paragraph.replace(OPEN_BOX, "$1 \u2610").replace(DONE_BOX, "$1 \u2611")

@Composable
private fun Paragraphs(
    text: String,
    notes: Map<String, String>,
    onEdit: (String) -> Unit
) {
    val paragraphs = remember(text) { planParagraphs(text) }
    LazyColumn(Modifier.fillMaxSize()) {
        itemsIndexed(paragraphs) { _, p ->
            Column(
                Modifier.fillMaxWidth().clickable(onClickLabel = "Comment") { onEdit(p) }
                    .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
            ) {
                Markdown(withBoxes(p))
                notes[p]?.let {
                    Text(
                        it,
                        Modifier.padding(start = Tokens.sp4, top = Tokens.sp2),
                        style = Type.subheadline,
                        color = av.accent
                    )
                }
            }
        }
    }
}

// chat is null once the build's chat is closed.
@Composable
private fun SpecFoot(hub: Hub, chat: String?, run: ChatRun?, notes: Int, onBuild: () -> Unit, onSend: () -> Unit) {
    val waits = run?.takeIf { it.state == "paused" && chat != null && !asksDesign(it) }
    if (waits == null && notes == 0) return
    Hairline()
    Row(
        Modifier.aboveSnacks(hub.shell.snackFloor).fillMaxWidth()
            .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        if (notes > 0) SendNotes(chat != null, notes, onSend, Modifier.weight(1f))
        if (waits != null && notes == 0 && offersDesign(waits)) StartDesign(hub, waits, onBuild)
        if (waits != null) StartBuild(hub, waits, notes > 0, onBuild, Modifier.weight(1f))
    }
}

@Composable
private fun SendNotes(open: Boolean, notes: Int, onSend: () -> Unit, modifier: Modifier = Modifier) = Button(
    if (open) "Send ${plural(notes, "comment")}" else "The build's chat is closed",
    onSend,
    modifier,
    variant = ButtonVariant.Filled,
    enabled = open,
    fill = true
)

// Back to the design step before anything is built; its page opens in place of the spec.
@Composable
private fun StartDesign(hub: Hub, run: ChatRun, onStart: () -> Unit) = Button(
    startLabel("design"),
    {
        hub.designAct(run.chatId, pathAct("design")) { started ->
            if (started) {
                onStart()
                hub.showDesign(run.chatId)
            }
        }
    },
    enabled = !hub.readOnly
)

@Composable
private fun StartBuild(
    hub: Hub,
    run: ChatRun,
    second: Boolean,
    onBuild: () -> Unit,
    modifier: Modifier = Modifier
) = Button(
    if (run.why == BUILD_APPROVE) "Build all" else "Resume",
    {
        hub.post(runCmd(run.id, "resume"), run.chatId)
        onBuild()
    },
    modifier,
    variant = if (second) ButtonVariant.Outlined else ButtonVariant.Filled,
    enabled = !hub.readOnly,
    fill = true
)
