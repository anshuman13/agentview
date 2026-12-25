package no.pradhan.agentview.nativeapp.chat.start

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.composer.PickRow
import no.pradhan.agentview.nativeapp.net.StartHow
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Tokens

@Composable
internal fun StartSheets(hub: Hub, f: Fresh, sheet: StartSheet, onDismiss: () -> Unit) {
    val info by hub.fresh.info.collectAsStateWithLifecycle()
    val how = f.picked.over(info?.how ?: StartHow())
    when (sheet) {
        StartSheet.Project -> ProjectSheet(hub, "Project", f.cwd, hub.fresh::pick, onDismiss)
        StartSheet.Place -> ChoiceSheet("Where it works", PLACES, placeOf(how), {
            hub.fresh.choose(StartHow(place = it.value))
        }, onDismiss)
        StartSheet.Way -> ChoiceSheet("How it starts", WAYS, wayOf(how), {
            hub.fresh.choose(StartHow(start = it.value))
        }, onDismiss)
        StartSheet.More -> MoreSheet(how, info?.provider != "codex", hub.fresh::choose, onDismiss)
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

// Of a new chat and of one that runs. Without `styles` for a provider that has none, such as Codex.
@Composable
internal fun MoreSheet(how: StartHow, styles: Boolean, onPick: (StartHow) -> Unit, onDismiss: () -> Unit) =
    Sheet(onDismiss, "How it works for you") {
        Cards("Permission", PERMISSIONS, permissionOf(how)) { onPick(permitted(it)) }
        if (styles) Cards("How it writes", STYLES, styleOf(how)) { onPick(StartHow(style = it.value)) }
        Button("Done", onDismiss, Modifier.padding(top = Tokens.sp8), ButtonVariant.Filled, fill = true)
    }

@Composable
private fun Cards(title: String, choices: List<StartChoice>, now: StartChoice?, onPick: (StartChoice) -> Unit) {
    SectionHeader(title)
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        choices.forEach { c -> PickRow(c.option, false, c == now) { onPick(c) } }
    }
}
