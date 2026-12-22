package no.pradhan.agentview.nativeapp.chat

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.ChoiceSetting
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.lastModel
import no.pradhan.agentview.nativeapp.app.hub.modelsOf
import no.pradhan.agentview.nativeapp.app.hub.newChat
import no.pradhan.agentview.nativeapp.chat.work.BUILD_HELPERS
import no.pradhan.agentview.nativeapp.chat.work.HelpersRow
import no.pradhan.agentview.nativeapp.chat.work.stepHelpers
import no.pradhan.agentview.nativeapp.net.newestModels
import no.pradhan.agentview.nativeapp.sessions.since
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.FactRow
import no.pradhan.agentview.nativeapp.ui.FormSheet
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.LocalRowFill
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.select

class RepoChoice(val key: String?, val name: String, val detail: String? = null)

private const val WORDS_LINES = 3

// A new chat: what to say, with the keyboard open, then where and how, one row each. repoKey or initial is the project
// it starts with, and text fills the box for the picked project until you type.
@Composable
fun NewChatSheet(
    hub: Hub,
    repoKey: String?,
    repos: List<RepoChoice>,
    onDismiss: () -> Unit,
    initial: String? = null,
    text: ((String?) -> String)? = null
) {
    var typed by rememberSaveable { mutableStateOf<String?>(null) }
    var repo by rememberSaveable { mutableStateOf(repoKey ?: initial) }
    var startMode by remember { mutableStateOf(START_MODES.first()) }
    var helpers by remember { mutableStateOf<Int?>(null) }
    val engine = rememberEngine(hub)
    val words = typed ?: text?.invoke(repo).orEmpty()
    // OpenRouter has no builds.
    val modes = START_MODES.filter { !engine.router || it.draft == null }
    val mode = startMode.takeIf { it in modes } ?: modes.first()
    val start = {
        val (draft, first) = startTexts(mode, words.trim().ifEmpty { null }, helpers)
        hub.newChat(
            repo,
            engine.model,
            mode = startModeFor(mode.mode, engine.provider),
            draft = draft,
            provider = engine.picked,
            text = first
        )
        onDismiss()
    }
    FormSheet("New chat", "Start", true, typed != null && words.isNotBlank(), start, onDismiss) {
        Words(words) { typed = it }
        if (repos.isNotEmpty()) ProjectRow(repos, repo) { repo = it }
        ChoiceSetting("Start as", modes.map { it.label to it.label }, mode.label) { label ->
            startMode = modes.first { it.label == label }
        }
        if (mode.draft != null) {
            HelpersRow(helpers ?: BUILD_HELPERS, null) { helpers = stepHelpers(helpers ?: BUILD_HELPERS, it) }
        }
        EngineRows(hub, engine)
        if (words.isEmpty()) OtherStarts(hub, repo, onDismiss)
    }
}

@Composable
private fun Words(words: String, onChange: (String) -> Unit) {
    val focus = remember { FocusRequester() }
    val window = LocalWindowInfo.current
    val keyboard = LocalSoftwareKeyboardController.current
    // The keyboard only comes for a window that has the focus, which the sheet gets a moment after it opens.
    LaunchedEffect(Unit) {
        snapshotFlow { window.isWindowFocused }.first { it }
        focus.requestFocus()
        keyboard?.show()
    }
    TextField(
        words,
        onChange,
        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4).focusRequester(focus),
        placeholder = "What should it do?",
        minLines = WORDS_LINES,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
    )
}

@Composable
private fun ProjectRow(repos: List<RepoChoice>, repo: String?, onPick: (String?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val name = repos.firstOrNull { it.key == repo }?.name ?: "Default folder"
    FactRow("Project", name, leads = true, onClick = { open = true })
    if (open) ProjectSheet(repos, repo, onPick, { open = false })
}

// The projects to pick from; all is the name of the row for every one of them.
@Composable
internal fun ProjectSheet(
    repos: List<RepoChoice>,
    picked: String?,
    onPick: (String?) -> Unit,
    onDismiss: () -> Unit,
    all: String? = null
) = Sheet(onDismiss, "Project", padded = false, full = false) {
    val pick = { key: String? ->
        onPick(key)
        onDismiss()
    }
    if (all != null) ChoiceRow(all, checked = picked == null, onClick = { pick(null) })
    repos.forEach { r -> ChoiceRow(r.name, r.detail, r.key == picked, { pick(r.key) }) }
}

// The provider and model a new chat starts with. picked is the provider to send, null when the server has no list.
private class Engine(
    val provider: String,
    val picked: String?,
    val model: String?,
    val router: Boolean,
    val providers: Picks,
    val models: Picks
)

// What can be picked, each with its name, and the one the chat gets.
private class Picks(val all: List<Pair<String, String>>, val current: String?, val pick: (String) -> Unit)

@Composable
private fun rememberEngine(hub: Hub): Engine {
    val all by hub.providers.collectAsStateWithLifecycle()
    val default by hub.defaultProvider.collectAsStateWithLifecycle()
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val on = all.filter { it.enabled }
    val provider = on.firstOrNull { it.id == picked } ?: on.firstOrNull { it.id == default } ?: on.firstOrNull()
    val group = modelGroup(provider?.id ?: default, all)
    val known by hub.modelsOf(group).collectAsStateWithLifecycle()
    var model by remember(known, group) { mutableStateOf(startModel(known, hub.lastModel(group))) }
    var route by remember(group) { mutableStateOf<String?>(null) }
    val router = group == "openrouter"
    val shown = remember(known, model) { newestModels(known, model) }
    return Engine(
        provider?.id ?: default,
        provider?.id,
        if (router) route else model,
        router,
        Picks(on.map { it.id to it.label }, provider?.id) { picked = it },
        Picks(shown.map { it.value to it.displayName.ifBlank { it.value } }, checkedModel(shown, model)) {
            if (router) route = it else model = it
        }
    )
}

@Composable
private fun Choices(label: String, picks: Picks) =
    ChoiceSetting(label, picks.all, picks.current.orEmpty(), onPick = picks.pick)

@Composable
private fun ColumnScope.EngineRows(hub: Hub, engine: Engine) {
    var routing by remember { mutableStateOf(false) }
    val models = engine.models
    engine.providers.takeIf { it.all.size > 1 }?.let { Choices("Provider", it) }
    if (engine.router) {
        FactRow("Model", engine.model?.let(::idOf) ?: "Default", leads = true, onClick = { routing = true })
    } else if (models.all.isNotEmpty()) {
        Choices("Model", models)
    }
    if (routing) {
        Sheet({ routing = false }, "Model", padded = false) {
            RouterPicker(hub, engine.model?.let(::idOf), {
                models.pick(it)
                routing = false
            })
        }
    }
}

// Until something is typed: talk instead, or go on with a closed chat of the project.
@Composable
private fun ColumnScope.OtherStarts(hub: Hub, repo: String?, onDismiss: () -> Unit) {
    if (hub.readOnly) return
    val live by hub.store.state.select { it.live }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val recent = remember(ws.saved, live, repo) { recentInRepo(ws.saved, live.map { it.sessionId }, repo) }
    val scope = rememberCoroutineScope()
    MoreRow("Ask by voice", {
        onDismiss()
        hub.voiceRequest.tryEmit(Unit)
    }, start = Tokens.listPad)
    if (recent.isEmpty()) return
    GroupHeading("Continue")
    CompositionLocalProvider(LocalRowFill provides av.containerLow) {
        recent.forEach { s ->
            ItemRow(s.title.ifBlank { UNTITLED }, {
                scope.launch {
                    if (hub.openSaved(s.sessionId)) {
                        hub.link.value = DeepLink(view = "agents")
                        onDismiss()
                    }
                }
            }, RowLead.Blank, line = since(s.lastModified))
        }
    }
}
