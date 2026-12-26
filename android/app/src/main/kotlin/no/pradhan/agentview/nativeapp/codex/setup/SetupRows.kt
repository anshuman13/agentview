package no.pradhan.agentview.nativeapp.codex.setup

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberCopyText

// What setup still needs or what broke, each with its fix, first in the Status sheet. onLeave closes the sheet when a
// fix is on another page.
@Composable
internal fun SetupList(hub: Hub, onLeave: () -> Unit) {
    val rows = hub.setup.rows
    if (rows.isEmpty()) return
    Column {
        SectionHeader("Setup")
        rows.forEach { SetupRowView(hub, it, onLeave) }
    }
}

@Composable
private fun SetupRowView(hub: Hub, row: SetupRow, onLeave: () -> Unit) {
    val setup = hub.setup
    val action = if (hub.readOnly) null else row.button
    var told by remember(row.id) { mutableStateOf<String?>(null) }
    Column {
        ListRow(
            row.text,
            leading = {
                if (row.state == "missing") AvIcon("info") else AvIcon("warning", tint = av.warn)
            },
            dense = true,
            trailing = {
                when {
                    setup.busy == row.id -> Note("Working")
                    action != null -> ActionButton(hub, row, action, onLeave) { told = it }
                }
            }
        )
        FixNote(hub, row.id, told)
    }
}

// Under a row of the Status sheet, which covers the message at the foot: why its button failed, else how to go on.
@Composable
internal fun FixNote(hub: Hub, id: String, told: String?) {
    val why = hub.setup.failed?.takeIf { it.first == id }?.second
    val text = why ?: told ?: return
    if (hub.setup.busy == id) return
    Text(
        text,
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad).padding(bottom = Tokens.sp8),
        style = Type.footnote,
        color = if (why != null) av.err else av.fgMuted
    )
}

@Composable
private fun ActionButton(
    hub: Hub,
    row: SetupRow,
    action: SetupAction,
    onLeave: () -> Unit,
    say: (String?) -> Unit
) {
    val run = rememberFix(hub, row, action, onLeave, say)
    Button(fixLabel(action), {
        say(null)
        run()
    }, size = ButtonSize.Sm)
}

// What to do on the page the button opened.
internal fun goOn(label: String) = "$label on the page that opened on the Mac"

fun fixLabel(action: SetupAction) = if (action.kind == "terminal") "Copy command" else action.label

// What the button of a setup row does, here, on the thread's card and in the brief. say tells how to go on at the Mac;
// a sheet that covers the message at the foot says it itself.
@Composable
internal fun rememberFix(
    hub: Hub,
    row: SetupRow,
    action: SetupAction,
    onLeave: () -> Unit = {},
    say: (String) -> Unit = { hub.notify(it) }
): () -> Unit {
    val uri = LocalUriHandler.current
    val copy = rememberCopyText()
    return {
        when (action.kind) {
            // Settings shows a sign-in that is under way.
            "signin" -> {
                hub.setup.signIn(action.value) { runCatching { uri.openUri(it) } }
                onLeave()
                hub.link.value = DeepLink(page = "settings", slug = "models")
            }
            "terminal" -> {
                copy.quietly(action.value)
                say("Command copied. Run it in a terminal on the Mac")
            }
            "post" -> hub.setup.post(row, action.value)
            "connectors" -> if (hub.writes.allowed()) {
                hub.setup.connectors(row.id, action.value) { say(goOn(action.label)) }
            }
            "page" -> {
                onLeave()
                hub.link.value = DeepLink(page = "settings", slug = action.value)
            }
            else -> hub.setup.recheck(row)
        }
    }
}

@Composable
internal fun Note(text: String) = Text(text, style = Type.footnote, color = av.fgMuted)
