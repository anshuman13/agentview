package no.pradhan.agentview.nativeapp.codex.setup

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.usage
import no.pradhan.agentview.nativeapp.ops.UsageAccount
import no.pradhan.agentview.nativeapp.ops.limitRows
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.FactRow
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.Hint

private const val CODEX = "codex"
private const val OPENROUTER = "openrouter"

// Settings, Accounts: who the connected Mac is signed in as and how much of the week each account has used. Only an
// account that is not signed in has a button; the rest is behind a tap.
@Composable
fun AccountsPage(hub: Hub, onRouter: () -> Unit, modifier: Modifier = Modifier) {
    val setup = hub.setup
    val connected by hub.connected.collectAsStateWithLifecycle()
    val (usage) = rememberLoad(connected) { hub.usage(1).accounts }
    val uri = LocalUriHandler.current
    var opened by remember { mutableStateOf<String?>(null) }
    val signIn = { id: String -> setup.signIn(id) { runCatching { uri.openUri(it) } } }
    WhileStarted(connected) { if (connected) setup.readAccounts() }
    val got = setup.accounts
    Column(modifier) {
        GroupHeading("Claude")
        when {
            got != null -> got.accounts.forEach { a ->
                AccountRow(
                    a.slot,
                    accountLine(a, got.accounts),
                    weekUsed(usage.data, a.id),
                    onSignIn = { signIn(a.id) }.takeIf { a.state != "in" && !hub.readOnly },
                    onOpen = { opened = a.id }.takeIf { a.state == "in" }
                )
            }
            setup.accountsFailed != null -> FailedState(
                "Could not read the accounts",
                setup::readAccounts,
                details = setup.accountsFailed,
                small = true
            )
            else -> Loading("Reading the accounts")
        }
        OtherAccounts(hub, usage.data, onRouter, signIn) { opened = CODEX }
    }
    opened?.let { id ->
        val account = got?.accounts?.firstOrNull { it.id == id }
        AccountSheet(
            account?.slot ?: "ChatGPT",
            account,
            usageOf(usage.data, id),
            onSignIn = { signIn(id) }.takeIf { !hub.readOnly }
        ) { opened = null }
    }
}

@Composable
private fun OtherAccounts(
    hub: Hub,
    usage: List<UsageAccount>?,
    onRouter: () -> Unit,
    onSignIn: (String) -> Unit,
    onCodex: () -> Unit
) {
    val providers by hub.providers.collectAsStateWithLifecycle()
    Column {
        GroupHeading("Other")
        providers.firstOrNull { it.id == CODEX }?.let { p ->
            AccountRow(
                "ChatGPT",
                if (p.enabled) null else p.note ?: "Not signed in",
                weekUsed(usage, CODEX),
                onSignIn = { onSignIn(CODEX) }.takeIf { !p.enabled && !hub.readOnly },
                onOpen = onCodex.takeIf { p.enabled }
            )
        }
        val ready = providers.any { it.id == OPENROUTER && it.enabled }
        ListRow(
            "OpenRouter",
            if (ready) "Pay per use" else "Pay per use, needs a key",
            trailing = if (ready || hub.readOnly) null else ({ Button("Add key", onRouter, size = ButtonSize.Sm) }),
            dense = true,
            onClick = onRouter
        )
    }
}

@Composable
private fun AccountRow(
    name: String,
    line: String?,
    week: String,
    onSignIn: (() -> Unit)?,
    onOpen: (() -> Unit)?
) {
    val end: (@Composable RowScope.() -> Unit)? = when {
        onSignIn != null -> ({ Button("Sign in", onSignIn, size = ButtonSize.Sm) })
        onOpen != null && week.isNotEmpty() -> ({ Text(week, style = Type.meta, color = av.fgMuted) })
        else -> null
    }
    ListRow(name, line, trailing = end, dense = true, onClick = onOpen)
}

// One signed-in account: who, how much of its limits is used, and the way to another one.
@Composable
private fun AccountSheet(
    name: String,
    account: ClaudeAccount?,
    usage: UsageAccount?,
    onSignIn: (() -> Unit)?,
    onDismiss: () -> Unit
) = Sheet(onDismiss, name, padded = false, full = false) {
    account?.email?.let { FactRow("Email", it) }
    account?.org?.let { FactRow("Organisation", it) }
    val latest = usage?.latest?.copy(models = emptyList(), extra = null)
    limitRows(latest, System.currentTimeMillis()).forEach { r ->
        FactRow(r.label, listOf("${r.pct}% used", r.text).filter { it.isNotEmpty() }.joinToString(", "))
    }
    account?.same?.let { Hint(it, av.warn) }
    if (onSignIn != null) {
        ButtonRow {
            Button("Sign in as someone else", {
                onDismiss()
                onSignIn()
            }, variant = ButtonVariant.Outlined, fill = true)
        }
    }
}
