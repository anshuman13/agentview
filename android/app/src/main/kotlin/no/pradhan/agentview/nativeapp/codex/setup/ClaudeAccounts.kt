package no.pradhan.agentview.nativeapp.codex.setup

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av

// Settings > Models: who each Claude account of the connected Mac is signed in as, with the sign-in of the setup rows.
@Composable
fun ClaudeAccountsSection(hub: Hub, modifier: Modifier = Modifier) {
    val setup = hub.setup
    val connected by hub.connected.collectAsStateWithLifecycle()
    WhileStarted(connected) { if (connected) setup.readAccounts() }
    val got = setup.accounts
    val why = setup.accountsFailed
    Column(modifier) {
        SectionHeader(if (got == null) "Claude accounts" else "Claude accounts on ${got.mac}")
        when {
            why != null -> ListRow(
                "Could not read the Claude accounts",
                why,
                trailing = { Button("Retry", setup::readAccounts, size = ButtonSize.Sm) }
            )
            got == null -> ListRow("Loading…", muted = true)
            else -> got.accounts.forEach { AccountRow(setup, it, hub.readOnly) }
        }
    }
}

@Composable
private fun AccountRow(setup: SetupState, account: ClaudeAccount, readOnly: Boolean) {
    val uri = LocalUriHandler.current
    val signing = setup.signing?.takeIf { it.id == account.id }
    val button: @Composable () -> Unit = {
        Button(
            account.button,
            { setup.signIn(account.id) { runCatching { uri.openUri(it) } } },
            size = ButtonSize.Sm
        )
    }
    Column {
        ListRow(
            account.slot,
            account.who,
            below = account.same?.let { same ->
                {
                    AvIcon("warning", tint = av.warn)
                    Text(same, style = Type.footnote, color = av.warn)
                }
            },
            trailing = if (readOnly || signing != null) null else ({ button() })
        )
        if (signing != null) {
            SignInSteps(
                setup,
                signing,
                Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad).padding(bottom = Tokens.sp8)
            )
        }
    }
}
