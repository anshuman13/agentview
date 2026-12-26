package no.pradhan.agentview.nativeapp.codex.told

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.aboveSnacks
import no.pradhan.agentview.nativeapp.ui.av

const val TOLD_ROUTE = "told"

// All you told Mordin, or one of them: told:<row key>.
@Composable
internal fun ToldPage(
    hub: Hub,
    st: CodexState,
    profile: String?,
    route: String,
    push: (String) -> Unit,
    onBack: () -> Unit
) = Column(Modifier.fillMaxSize()) {
    PageHeader("What to tell you about", onBack)
    val rows = remember(st.thread, profile) { toldRows(st.thread, profile) }
    val one = rows.firstOrNull { it.key == route.substringAfter(':', "") }
    when {
        one != null -> OneTold(one, Modifier.weight(1f))
        rows.isEmpty() -> EmptyState("Nothing here", "Say to Mordin what you want to hear about, and when.")
        else -> Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            rows.forEach { r ->
                val told = toldIn(r) ?: return@forEach
                ListRow(
                    told.about,
                    trailing = { Text(told.time, style = Type.meta, color = av.fgMuted) },
                    onClick = { push("$TOLD_ROUTE:${r.key}") }
                )
            }
        }
    }
    if (one != null && !hub.readOnly) {
        ButtonRow(Modifier.aboveSnacks(hub.shell.snackFloor).padding(vertical = Tokens.sp6)) {
            val remove = {
                if (removeTold(hub.codex, one) { text, undo -> hub.notify(text, undo) }) onBack()
            }
            Button("Remove", remove, Modifier.weight(1f), ButtonVariant.Danger)
        }
    }
}

@Composable
private fun OneTold(row: Row, modifier: Modifier = Modifier) = Column(
    modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp8),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
) {
    Text(toldIn(row)?.about.orEmpty(), style = Type.headline, color = av.fg)
    Text(toldLine(row), style = Type.body, color = av.fg)
    Text("To change it, say it to Mordin in other words.", style = Type.body, color = av.fgMuted)
}
