package no.pradhan.agentview.nativeapp.chat.start

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.projects
import no.pradhan.agentview.nativeapp.chat.boldMatches
import no.pradhan.agentview.nativeapp.chat.composer.PickRow
import no.pradhan.agentview.nativeapp.net.StartHow
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.ShowAll
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.select

// How many projects show before "Show all".
private const val RECENT_PROJECTS = 8

@Composable
internal fun StartSheets(hub: Hub, f: Fresh, sheet: StartSheet, onDismiss: () -> Unit) {
    val info by hub.fresh.info.collectAsStateWithLifecycle()
    val how = f.picked.over(info?.how ?: StartHow())
    when (sheet) {
        StartSheet.Project -> ProjectSheet(hub, f.cwd, hub.fresh::pick, onDismiss)
        StartSheet.Place -> ChoiceSheet("Where it works", PLACES, placeOf(how), {
            hub.fresh.choose(StartHow(place = it.value))
        }, onDismiss)
        StartSheet.Way -> ChoiceSheet("How it starts", WAYS, wayOf(how), {
            hub.fresh.choose(StartHow(start = it.value))
        }, onDismiss)
        StartSheet.More -> MoreSheet(how, info?.provider == "codex", hub.fresh::choose, onDismiss)
    }
}

@Composable
private fun ChoiceSheet(
    title: String,
    choices: List<StartChoice>,
    now: StartChoice,
    onPick: (StartChoice) -> Unit,
    onDismiss: () -> Unit
) = Sheet(onDismiss, title, padded = false) {
    choices.forEach { c ->
        ChoiceRow(c.label, c.about, c == now, onClick = {
            onPick(c)
            onDismiss()
        })
    }
}

// Codex has no writing styles.
@Composable
private fun MoreSheet(how: StartHow, codex: Boolean, onPick: (StartHow) -> Unit, onDismiss: () -> Unit) =
    Sheet(onDismiss, "How it works for you") {
        Cards("Permission", PERMISSIONS, permissionOf(how)) { onPick(permitted(it)) }
        if (!codex) Cards("How it writes", STYLES, styleOf(how)) { onPick(StartHow(style = it.value)) }
        Button("Done", onDismiss, Modifier.padding(top = Tokens.sp8), ButtonVariant.Filled, fill = true)
    }

@Composable
private fun Cards(title: String, choices: List<StartChoice>, now: StartChoice?, onPick: (StartChoice) -> Unit) {
    SectionHeader(title)
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        choices.forEach { c -> PickRow(c.option, false, c == now) { onPick(c) } }
    }
}

// The projects to pick from, with a search over all of them.
@Composable
private fun ProjectSheet(hub: Hub, picked: String?, onPick: (String?) -> Unit, onDismiss: () -> Unit) =
    Sheet(onDismiss, "Project", padded = false) {
        val live by hub.store.state.select { it.live }
        val ws by hub.workspace.collectAsStateWithLifecycle()
        val repos = remember(live, ws) { hub.projects(picked).second }
        var query by rememberSaveable { mutableStateOf("") }
        var full by rememberSaveable { mutableStateOf(false) }
        var tallest by remember { mutableIntStateOf(0) }
        val found = remember(repos, query) { foundRepos(repos, query) }
        val shown = if (full || query.isNotBlank()) found else found.take(RECENT_PROJECTS)
        SearchField(query, { query = it }, "Search projects")
        // As high as it has been, so the sheet stays put while you type.
        Column(
            Modifier.heightIn(min = with(LocalDensity.current) { tallest.toDp() })
                .onSizeChanged { tallest = maxOf(tallest, it.height) }
        ) {
            shown.forEach { r ->
                ChoiceRow(boldMatches(r.name, query), r.detail, r.key == picked, onClick = {
                    onPick(r.key)
                    onDismiss()
                })
            }
            if (shown.isEmpty()) EmptyState("No project matches")
            if (shown.size < found.size) ShowAll(found.size, { full = true })
        }
    }
