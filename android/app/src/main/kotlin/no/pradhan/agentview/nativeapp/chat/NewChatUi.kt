package no.pradhan.agentview.nativeapp.chat

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.lastModel
import no.pradhan.agentview.nativeapp.app.hub.modelsOf
import no.pradhan.agentview.nativeapp.app.hub.newChat
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.chat.work.BUILD_HELPERS
import no.pradhan.agentview.nativeapp.chat.work.HelpersRow
import no.pradhan.agentview.nativeapp.chat.work.stepHelpers
import no.pradhan.agentview.nativeapp.codex.meetings.displayName
import no.pradhan.agentview.nativeapp.net.ProviderOption
import no.pradhan.agentview.nativeapp.net.newestModels
import no.pradhan.agentview.nativeapp.sessions.shownChoices
import no.pradhan.agentview.nativeapp.sessions.since
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.ROW_TITLE_LINES
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.ShowAll
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.UNTITLED
import no.pradhan.agentview.nativeapp.ui.select

class RepoChoice(val key: String?, val name: String, val detail: String? = null)

@Composable
fun NewChatSheet(
    hub: Hub,
    repoKey: String?,
    repos: List<RepoChoice>,
    onDismiss: () -> Unit,
    initial: String? = null,
    text: ((String?) -> String)? = null
) {
    val providers by hub.providers.collectAsStateWithLifecycle()
    val default by hub.defaultProvider.collectAsStateWithLifecycle()
    var picked by remember { mutableStateOf<ProviderOption?>(null) }
    val provider = picked ?: providers.firstOrNull {
        it.id == default && it.enabled
    } ?: providers.firstOrNull { it.enabled }
    val group = modelGroup(provider?.id ?: default, providers)
    val models by hub.modelsOf(group).collectAsStateWithLifecycle()
    var repo by remember { mutableStateOf(repoKey ?: initial) }
    var allRepos by remember { mutableStateOf(false) }
    var model by remember(models, group) { mutableStateOf(startModel(models, hub.lastModel(group))) }
    var router by remember(group) { mutableStateOf<String?>(null) }
    var startMode by remember(group) { mutableStateOf(START_MODES.first()) }
    var helpers by remember { mutableStateOf<Int?>(null) }
    val live by hub.store.state.select { it.live }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val start = {
        val (draft, first) = startTexts(startMode, text?.invoke(repo), helpers)
        hub.newChat(
            repo,
            if (group == "openrouter") router else model,
            mode = startModeFor(startMode.mode, provider?.id ?: default),
            draft = draft,
            provider = provider?.id,
            text = first
        )
        onDismiss()
    }
    Sheet(
        onDismiss,
        "New chat",
        padded = false,
        full = false,
        action = {
            Button(
                "Start",
                start,
                Modifier.padding(end = Tokens.sp6),
                variant = ButtonVariant.Filled,
                enabled = group != "openrouter" || router != null,
                size = ButtonSize.Sm
            )
        }
    ) {
        SectionHeader("Start as")
        Group {
            START_MODES.filter { group != "openrouter" || it.draft == null }.forEachIndexed { i, m ->
                if (i > 0) Hairline()
                ChoiceRow(m.label, onClick = { startMode = m }, checked = m == startMode)
            }
            if (startMode.draft != null) {
                Hairline()
                HelpersRow(helpers ?: BUILD_HELPERS, "At most this many beside the main agent") {
                    helpers = stepHelpers(helpers ?: BUILD_HELPERS, it)
                }
            }
        }
        if (providers.size > 1) {
            SectionHeader("Provider")
            Group {
                providers.forEachIndexed { i, p ->
                    if (i > 0) Hairline()
                    ChoiceRow(
                        p.label,
                        if (p.enabled) null else p.note,
                        onClick = if (p.enabled) { { picked = p } } else null,
                        checked = p.id == provider?.id
                    )
                }
            }
        }
        if (repoKey == null && repos.isNotEmpty()) {
            SectionHeader("Repo")
            val rows = shownChoices(repos, repo, allRepos)
            Group {
                rows.forEachIndexed { i, r ->
                    if (i > 0) Hairline()
                    ChoiceRow(r.name, r.detail, onClick = { repo = r.key }, checked = r.key == repo)
                }
            }
            if (rows.size < repos.size) {
                ShowAll(repos.size, { allRepos = true })
            }
        }
        val recent = remember(ws.saved, live, repo) { recentInRepo(ws.saved, live.map { it.sessionId }, repo) }
        if (!hub.readOnly && recent.isNotEmpty()) {
            SectionHeader("Continue")
            Group {
                recent.forEachIndexed { i, s ->
                    if (i > 0) Hairline()
                    ListRow(
                        s.title.ifBlank { UNTITLED },
                        since(
                            s.lastModified
                        ),
                        leading = { AvIcon("history") },
                        clamp = ROW_TITLE_LINES,
                        onClick = {
                            scope.launch {
                                if (hub.openSaved(
                                        s.sessionId
                                    )
                                ) {
                                    hub.link.value = DeepLink(view = "agents")
                                    onDismiss()
                                }
                            }
                        }
                    )
                }
            }
        }
        val shown = remember(models, model) { newestModels(models, model) }
        if (group == "openrouter") {
            RouterPicker(hub) { router = it }
        } else if (shown.isNotEmpty()) {
            val checked = checkedModel(shown, model)
            SectionHeader("Model")
            Group {
                shown.forEachIndexed { i, m ->
                    if (i > 0) Hairline()
                    ChoiceRow(
                        m.displayName.ifBlank { m.value },
                        m.description,
                        onClick = { model = m.value },
                        checked = m.value == checked
                    )
                }
            }
        }
    }
}
