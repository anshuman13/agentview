package no.pradhan.agentview.nativeapp.app

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.setDefaultProvider
import no.pradhan.agentview.nativeapp.app.hub.setFeatureUse
import no.pradhan.agentview.nativeapp.chat.RouterPicker
import no.pradhan.agentview.nativeapp.codex.setup.ClaudeAccountsSection
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.SettingsRow
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Toggle
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.workspace.PageBody

private val SETTINGS_GROUPS = listOf("Appearance", "Notifications", "Models", "Privacy", "About")

// The group a setup row opens; the Mac address is on the first page.
internal fun settingsGroup(page: String?) = if (page == "models") "Models" else null

// Settings: groups (Appearance, Notifications, Models, Privacy, About), each its own page, and the Mac address.
@Composable
fun SettingsScreen(hub: Hub, onBack: () -> Unit, onOrigin: () -> Unit) {
    var group by rememberSaveable { mutableStateOf("") }
    val asked by hub.shell.settingsGroup.collectAsStateWithLifecycle()
    LaunchedEffect(asked) {
        asked?.let { group = it }
        hub.shell.settingsGroup.value = null
    }
    Column(Modifier.fillMaxSize()) {
        BackHandler(group.isNotEmpty()) { group = "" }
        PageHeader(group.ifEmpty { "Settings" }, if (group.isEmpty()) onBack else { { group = "" } })
        PageBody {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = Tokens.sp16)) {
                when (group) {
                    "Appearance" -> AppearanceSettings(hub)
                    "Notifications" -> NoticeSettings(hub)
                    "Models" -> ModelSettings(hub)
                    "Privacy" -> PrivacySettings(hub)
                    "About" -> AboutSettings(hub)
                    else -> SettingsRoot(hub, { group = it }, onOrigin)
                }
            }
        }
    }
}

@Composable
private fun SettingsRoot(hub: Hub, onGroup: (String) -> Unit, onOrigin: () -> Unit) {
    val origin by hub.origin.collectAsStateWithLifecycle()
    SETTINGS_GROUPS.forEach {
        SettingsRow(it, onClick = { onGroup(it) })
    }
    SettingsRow("Mac address", hint = origin, onClick = onOrigin)
}

@Composable
private fun ModelSettings(hub: Hub) {
    val providers by hub.providers.collectAsStateWithLifecycle()
    val default by hub.defaultProvider.collectAsStateWithLifecycle()
    var configure by remember { mutableStateOf(false) }
    ClaudeAccountsSection(hub)
    SectionHeader("Providers")
    ListRow("OpenRouter models", onClick = { configure = !configure })
    if (configure) RouterPicker(hub)
    providers.forEach { p -> ListRow(p.label, if (p.enabled) "Ready" else p.note) }
    ChoiceSetting(
        "New chats",
        providers.filter { it.enabled || it.id == default }.map { it.id to it.label },
        default,
        onPick = hub::setDefaultProvider
    )
}

@Composable
private fun PrivacySettings(hub: Hub) {
    val analytics by hub.featureUse.collectAsStateWithLifecycle()
    var info by remember { mutableStateOf(false) }
    var turnOff by remember { mutableStateOf(false) }
    SectionHeader(
        "Analytics",
        color = av.fg,
        action = { IconBtn("info", "About feature analytics", { info = true }) }
    )
    ListRow(
        "Feature analytics",
        if (analytics) "On" else "Off",
        toggle = Toggle(analytics, enabled = !hub.readOnly) { if (it) hub.setFeatureUse(true) else turnOff = true }
    )
    if (turnOff) {
        ConfirmDialog(
            "Turn off feature analytics?",
            "The counts so far are deleted.",
            "Turn off",
            {
                turnOff = false
                hub.setFeatureUse(false)
            },
            onDismiss = { turnOff = false }
        )
    }
    if (info) {
        Sheet({ info = false }, "Feature analytics", full = false) {
            Group { ListRow("Counts per feature per day, kept on this Mac for 90 days, never sent anywhere.") }
        }
    }
}

@Composable
private fun AboutSettings(hub: Hub) {
    val analytics by hub.featureUse.collectAsStateWithLifecycle()
    val hidden by hub.hiddenFeatures.collectAsStateWithLifecycle()
    var use by remember { mutableStateOf(false) }
    val ctx = LocalContext.current
    val version = remember(ctx) {
        runCatching { ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName }.getOrNull() ?: "Unknown"
    }
    SettingsRow("Installed version", value = version)
    if (analytics || hidden.isNotEmpty()) SettingsRow("Feature use", onClick = { use = true })
    if (use) FeatureUseSheet(hub) { use = false }
}
