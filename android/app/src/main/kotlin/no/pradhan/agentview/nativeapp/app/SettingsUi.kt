package no.pradhan.agentview.nativeapp.app

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.knownMacs
import no.pradhan.agentview.nativeapp.app.hub.setDefaultProvider
import no.pradhan.agentview.nativeapp.app.hub.setFeatureUse
import no.pradhan.agentview.nativeapp.app.hub.setQuietHours
import no.pradhan.agentview.nativeapp.app.hub.setLook
import no.pradhan.agentview.nativeapp.app.hub.setTheme
import no.pradhan.agentview.nativeapp.app.push.PushSetting
import no.pradhan.agentview.nativeapp.chat.router.RouterPage
import no.pradhan.agentview.nativeapp.codex.setup.AccountsPage
import no.pradhan.agentview.nativeapp.codex.setup.SignInPage
import no.pradhan.agentview.nativeapp.codex.setup.signedInText
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.FactRow
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import io.github.anshuman13.tilework.ListRow
import no.pradhan.agentview.nativeapp.ui.PageBody
import no.pradhan.agentview.nativeapp.ui.PageHeader
import io.github.anshuman13.tilework.Toggle
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.transcriptText

import no.pradhan.agentview.nativeapp.ui.colors.Looks

private const val ACCOUNTS = "accounts"
private const val OPENROUTER = "openrouter"
private const val TEXT = "text"
private const val NOTICES = "notices"

private val THEMES = listOf("" to "System", "light" to "Light", "dark" to "Dark")
private val LOOKS = listOf("" to "Mekk") + Looks.keys.map { it to it.replaceFirstChar(Char::uppercase) }

// The page a setup row opens.
internal fun settingsGroup(page: String?) = if (page == "models") ACCOUNTS else null

// Settings: every setting with its value, in four groups. Accounts, OpenRouter, Text and code and Notifications have a
// page of their own, and a sign-in that is under way covers them all.
@Composable
fun SettingsScreen(hub: Hub, onBack: () -> Unit, onOrigin: () -> Unit, start: String = "") {
    // The open page after the ones it was opened from, "accounts/openrouter"; empty is Settings itself. A link opens
    // the page `start`, which Back leaves.
    var path by rememberSaveable { mutableStateOf(start) }
    val up = { if (path == start) onBack() else path = path.substringBeforeLast('/', "") }
    val open = { page: String -> path = if (path.isEmpty()) page else "$path/$page" }
    BackHandler(path != start, up)
    // Its fields can hold a key, so only the page is told.
    TellPage { pageText("Settings", path.substringAfterLast('/')) }
    val signing = hub.setup.signing
    if (signing != null) {
        BackHandler(onBack = hub.setup::cancel)
        SignInPage(hub.setup, signing)
    } else {
        when (path.substringAfterLast('/')) {
            ACCOUNTS -> SettingsPage("Accounts", up) { AccountsPage(hub, { open(OPENROUTER) }) }
            OPENROUTER -> RouterPage(hub, up)
            TEXT -> SettingsPage("Text and code", up) { AppearanceSettings(hub) }
            NOTICES -> SettingsPage("Notifications", up) { NoticeSettings(hub) }
            else -> SettingsPage("Settings", onBack) {
                AgentRows(hub, open)
                PhoneRows(hub, open)
                ConnectionRows(hub, onOrigin)
                AboutRows(hub)
            }
        }
    }
}

@Composable
private fun SettingsPage(title: String, onBack: () -> Unit, content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.fillMaxSize()) {
        PageHeader(title, onBack)
        PageBody {
            Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = Tokens.sp16),
                content = content
            )
        }
    }

@Composable
private fun ColumnScope.AgentRows(hub: Hub, onPage: (String) -> Unit) {
    val setup = hub.setup
    val connected by hub.connected.collectAsStateWithLifecycle()
    val providers by hub.providers.collectAsStateWithLifecycle()
    val default by hub.defaultProvider.collectAsStateWithLifecycle()
    WhileStarted(connected) { if (connected) setup.readAccounts() }
    GroupHeading("Agents")
    FactRow(
        "Accounts",
        signedInText(setup.accounts?.accounts, providers),
        leads = true,
        onClick = { onPage(ACCOUNTS) }
    )
    ChoiceSetting(
        "New chats use",
        providers.filter { it.enabled || it.id == default }.map { it.id to it.label },
        default,
        onPick = hub::setDefaultProvider
    )
    FactRow(
        "OpenRouter",
        if (providers.any { it.id == OPENROUTER && it.enabled }) "On" else "Off",
        leads = true,
        onClick = { onPage(OPENROUTER) }
    )
}

@Composable
private fun ColumnScope.PhoneRows(hub: Hub, onPage: (String) -> Unit) {
    val theme by hub.theme.collectAsStateWithLifecycle()
    val look by hub.look.collectAsStateWithLifecycle()
    val notices by hub.noticesOn.collectAsStateWithLifecycle()
    val quiet by hub.quietHours.collectAsStateWithLifecycle()
    GroupHeading("This phone")
    ChoiceSetting("Theme", THEMES, theme, onPick = hub::setTheme)
    ChoiceSetting("Colours", LOOKS, look, onPick = hub::setLook)
    FactRow("Text and code", transcriptText.label, leads = true, onClick = { onPage(TEXT) })
    FactRow("Notifications", noticesText(notices), leads = true, onClick = { onPage(NOTICES) })
    PushSetting(hub, usedMac(hub))
    ChoiceSetting(
        "Quiet hours",
        listOf("" to "Off") + QUIET_HOURS.map { it to quietText(it) },
        quiet.takeIf { it in QUIET_HOURS }.orEmpty(),
        onPick = hub::setQuietHours
    )
}

@Composable
private fun ColumnScope.ConnectionRows(hub: Hub, onOrigin: () -> Unit) {
    GroupHeading("Connection")
    FactRow("Mac", usedMac(hub), leads = true, onClick = onOrigin)
}

// The name of the Mac in use.
@Composable
internal fun usedMac(hub: Hub): String {
    val origin by hub.origin.collectAsStateWithLifecycle()
    val said = hub.setup.accounts?.mac.orEmpty()
    return remember(origin, said) { said.ifEmpty { macName(hub.knownMacs(), origin) } }
}

@Composable
private fun ColumnScope.AboutRows(hub: Hub) {
    val counts by hub.featureUse.collectAsStateWithLifecycle()
    val hidden by hub.hiddenFeatures.collectAsStateWithLifecycle()
    var turnOff by remember { mutableStateOf(false) }
    var use by remember { mutableStateOf(false) }
    val ctx = LocalContext.current
    val version = remember(ctx) {
        runCatching { ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName }.getOrNull() ?: "Unknown"
    }
    GroupHeading("About")
    FactRow("Version", version)
    ListRow(
        "Count which features I use",
        "Kept on the Mac for 90 days, never sent anywhere",
        toggle = Toggle(counts, enabled = !hub.readOnly) { if (it) hub.setFeatureUse(true) else turnOff = true }
    )
    if (counts || hidden.isNotEmpty()) FactRow("Feature use", "", leads = true, onClick = { use = true })
    if (use) FeatureUseSheet(hub) { use = false }
    if (turnOff) {
        ConfirmDialog(
            "Stop counting features?",
            "The counts so far are deleted.",
            "Stop counting",
            { hub.setFeatureUse(false) },
            onDismiss = { turnOff = false }
        )
    }
}
