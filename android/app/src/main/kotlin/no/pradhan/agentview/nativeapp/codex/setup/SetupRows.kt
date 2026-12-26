package no.pradhan.agentview.nativeapp.codex.setup

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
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
                    action != null -> ActionButton(hub, row, action, onLeave)
                }
            }
        )
        val why = setup.failed?.takeIf { it.first == row.id }?.second
        if (why != null) {
            Text(
                why,
                Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad).padding(bottom = Tokens.sp8),
                style = Type.footnote,
                color = av.err
            )
        }
    }
}

@Composable
private fun ActionButton(hub: Hub, row: SetupRow, action: SetupAction, onLeave: () -> Unit) =
    Button(fixLabel(action), rememberFix(hub, row, action, onLeave), size = ButtonSize.Sm)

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
                hub.setup.connectors(row, action.value) { say("${action.label} on the page that opened on the Mac") }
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
private fun Note(text: String) = Text(text, style = Type.footnote, color = av.fgMuted)
