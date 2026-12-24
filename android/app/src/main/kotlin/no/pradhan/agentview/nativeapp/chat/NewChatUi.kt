package no.pradhan.agentview.nativeapp.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.first
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.lastModel
import no.pradhan.agentview.nativeapp.app.hub.modelsOf
import no.pradhan.agentview.nativeapp.app.hub.newChat
import no.pradhan.agentview.nativeapp.chat.composer.SendCircle
import no.pradhan.agentview.nativeapp.chat.router.RouterPicker
import no.pradhan.agentview.nativeapp.chat.router.idOf
import no.pradhan.agentview.nativeapp.chat.voice.Dictation
import no.pradhan.agentview.nativeapp.chat.voice.rememberVoice
import no.pradhan.agentview.nativeapp.chat.work.BUILD_HELPERS
import no.pradhan.agentview.nativeapp.chat.work.HelpersRow
import no.pradhan.agentview.nativeapp.chat.work.stepHelpers
import no.pradhan.agentview.nativeapp.net.newestModels
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.ChipRow
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.InlineField
import no.pradhan.agentview.nativeapp.ui.LevelLine
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.ShowAll
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WriteSheet
import no.pradhan.agentview.nativeapp.ui.av

class RepoChoice(val key: String?, val name: String, val detail: String? = null)

private const val WORDS_LINES = 3
private const val MOST_LINES = 10

// How many projects show before "Show all".
private const val RECENT_PROJECTS = 8

// A new chat: what to say, right above the keyboard, with where and how as chips under it. repoKey or initial is the
// project it starts with, and text fills the box for the picked project until you type.
@Composable
fun NewChatSheet(
    hub: Hub,
    repoKey: String?,
    repos: List<RepoChoice>,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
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
    val start = { said: String ->
        val (draft, first) = startTexts(mode, said.trim().ifEmpty { null }, helpers)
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
    val dictation = remember { Dictation() }
    val latest by rememberUpdatedState(words)
    val (voice, listen) = rememberVoice(Unit, { spoken, final ->
        dictation.apply(latest, latest.length, spoken, final)?.let { typed = it.first }
    }, { hub.notify(it) })
    WriteSheet(typed != null && words.isNotBlank(), onDismiss, modifier) {
        Words(words) {
            dictation.typed(it, it.length)
            typed = it
        }
        ChipRow {
            if (repos.isNotEmpty()) ProjectChip(repos, repo) { repo = it }
            ModeChip(modes, mode, helpers, { helpers = it }) { startMode = it }
            EngineChip(hub, engine)
        }
        Row(Modifier.padding(horizontal = Tokens.sp4), verticalAlignment = Alignment.CenterVertically) {
            if (voice.listening) {
                LevelLine({ voice.levels }, Modifier.weight(1f).padding(horizontal = Tokens.sp4))
                IconBtn("debug-stop", "Stop dictation", voice::stop)
            } else {
                Spacer(Modifier.weight(1f))
                IconBtn("mic", "Dictate", {
                    dictation.begin(words)
                    listen()
                })
            }
            SendCircle("Start", true, { if (voice.listening) voice.stop { start(latest) } else start(words) }) {
                AvIcon("arrow-up", null, Tokens.iconLg, tint = av.bg)
            }
        }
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
    val line = with(LocalDensity.current) { Type.body.lineHeight.toDp() }
    InlineField(
        words,
        onChange,
        Modifier.fillMaxWidth().heightIn(line * WORDS_LINES, line * MOST_LINES)
            .padding(horizontal = Tokens.listPad).focusRequester(focus),
        placeholder = "What should it do?",
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
    )
}

@Composable
private fun ProjectChip(repos: List<RepoChoice>, repo: String?, onPick: (String?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Chip(repos.firstOrNull { it.key == repo }?.name ?: "Default folder", { open = true }, on = true, icon = "folder")
    if (open) ProjectSheet(repos, repo, onPick, { open = false })
}

// The projects to pick from, with a search over all of them; all is the name of the row for every one of them.
@Composable
internal fun ProjectSheet(
    repos: List<RepoChoice>,
    picked: String?,
    onPick: (String?) -> Unit,
    onDismiss: () -> Unit,
    all: String? = null
) = Sheet(onDismiss, "Project", padded = false) {
    var query by rememberSaveable { mutableStateOf("") }
    var full by rememberSaveable { mutableStateOf(false) }
    var tallest by remember { mutableIntStateOf(0) }
    val pick = { key: String? ->
        onPick(key)
        onDismiss()
    }
    val found = remember(repos, query) { foundRepos(repos, query) }
    val shown = if (full || query.isNotBlank()) found else found.take(RECENT_PROJECTS)
    SearchField(query, { query = it }, "Find a project")
    // As high as it has been, so the sheet stays put while you type.
    Column(
        Modifier.heightIn(min = with(LocalDensity.current) { tallest.toDp() })
            .onSizeChanged { tallest = maxOf(tallest, it.height) }
    ) {
        if (all != null && query.isBlank()) ChoiceRow(all, checked = picked == null, onClick = { pick(null) })
        shown.forEach { r ->
            ChoiceRow(boldMatches(r.name, query), r.detail, r.key == picked, onClick = { pick(r.key) })
        }
        if (shown.isEmpty()) EmptyState("No project matches")
        if (shown.size < found.size) ShowAll(found.size, { full = true })
    }
}

@Composable
private fun ModeChip(
    modes: List<StartMode>,
    mode: StartMode,
    helpers: Int?,
    onHelpers: (Int) -> Unit,
    onPick: (StartMode) -> Unit
) {
    var open by remember { mutableStateOf(false) }
    Chip(mode.label, { open = true }, on = true)
    if (!open) return
    Sheet({ open = false }, "Start as", padded = false) {
        modes.forEach { m ->
            ChoiceRow(m.label, m.about, m == mode) {
                onPick(m)
                // Build stays open for its helpers.
                if (m.draft == null) open = false
            }
        }
        if (mode.draft != null) {
            val n = helpers ?: BUILD_HELPERS
            HelpersRow(n, null) { onHelpers(stepHelpers(n, it)) }
        }
    }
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

// The model, and the provider when there is more than one, in one sheet.
@Composable
private fun EngineChip(hub: Hub, engine: Engine) {
    var open by remember { mutableStateOf(false) }
    val models = engine.models
    val name = if (engine.router) {
        engine.model?.let(::idOf)
    } else {
        models.all.firstOrNull { it.first == models.current }?.second
    }
    val provider = engine.providers.all.firstOrNull { it.first == engine.providers.current }?.second
    Chip(name ?: provider ?: "Model", { open = true }, on = true)
    if (!open) return
    Sheet({ open = false }, "Model", padded = false) {
        if (engine.providers.all.size > 1) {
            ChipRow {
                engine.providers.all.forEach { (id, label) ->
                    Chip(label, { engine.providers.pick(id) }, on = id == engine.providers.current)
                }
            }
        }
        if (engine.router) {
            RouterPicker(hub, engine.model?.let(::idOf), {
                models.pick(it)
                open = false
            })
        } else {
            models.all.forEach { (id, label) ->
                ChoiceRow(label, checked = id == models.current, onClick = {
                    models.pick(id)
                    open = false
                })
            }
        }
    }
}
