package no.pradhan.agentview.nativeapp.app

import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import no.pradhan.agentview.nativeapp.app.hub.DEFAULT_CODE_FONT
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.notify
import no.pradhan.agentview.nativeapp.app.hub.setCodeFont
import no.pradhan.agentview.nativeapp.app.hub.setDefaultProvider
import no.pradhan.agentview.nativeapp.app.hub.setFeatureUse
import no.pradhan.agentview.nativeapp.app.hub.setNotify
import no.pradhan.agentview.nativeapp.app.hub.setQuietHours
import no.pradhan.agentview.nativeapp.app.hub.setTheme
import no.pradhan.agentview.nativeapp.app.hub.setTranscriptView
import no.pradhan.agentview.nativeapp.app.hub.setTranscriptWidth
import no.pradhan.agentview.nativeapp.chat.transcript.TRANSCRIPT_VIEWS
import no.pradhan.agentview.nativeapp.codex.syncLine
import no.pradhan.agentview.nativeapp.ui.CODE_FONT_SIZES
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Toggle
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberNow
import no.pradhan.agentview.nativeapp.workspace.PageBody

private val VIEW_META =
    mapOf(
        "normal" to "Thinking and tool steps start shut",
        "thinking" to "The thought line stays after a turn",
        "verbose" to "Thinking and tool steps start open"
    )

// Settings (web/src/app/shell/settings/Settings.tsx): Appearance, Phone, Privacy and About groups.
@Composable
fun SettingsScreen(hub: Hub, onBack: () -> Unit, onOrigin: () -> Unit) {
    val theme by hub.theme.collectAsStateWithLifecycle()
    val transcriptView by hub.transcriptView.collectAsStateWithLifecycle()
    val transcriptWidth by hub.transcriptWidth.collectAsStateWithLifecycle()
    val codeFont by hub.codeFont.collectAsStateWithLifecycle()
    val origin by hub.origin.collectAsStateWithLifecycle()
    val notify by hub.notifyOn.collectAsStateWithLifecycle()
    val quiet = hub.quietHours.collectAsStateWithLifecycle().value.takeIf { it in QUIET_HOURS } ?: ""
    val granted by hub.granted.collectAsStateWithLifecycle()
    val providers by hub.providers.collectAsStateWithLifecycle()
    val default by hub.defaultProvider.collectAsStateWithLifecycle()
    val analytics by hub.featureUse.collectAsStateWithLifecycle()
    val anyHidden = hub.hiddenFeatures.collectAsStateWithLifecycle().value.isNotEmpty()
    var dialog by rememberSaveable { mutableStateOf("") }
    val ctx = LocalContext.current
    val version = runCatching { ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName }.getOrNull()
        ?: "Unknown"
    val dark = when (theme) { "dark" -> true
        "light" -> false
        else -> isSystemInDarkTheme() }
    Column(Modifier.fillMaxSize()) {
        PageHeader("Settings", onBack, serif = true)
        PageBody {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = Tokens.sp16)) {
                SectionHeader("Appearance", color = av.fg)
                Group {
                    val menu = remember { mutableStateOf(false) }
                    val themeLabel = (if (dark) "Dark" else "Light") + if (theme.isEmpty()) " (system)" else ""
                    ListRow("Theme", themeLabel, onClick = {
                        menu.value = true
                    }, trailing = {
                        Box {
                            Chevron()
                            Menu(menu.value, { menu.value = false }) {
                                listOf(
                                    Triple("", "System", "device-mobile"),
                                    Triple("light", "Light", "lightbulb"),
                                    Triple("dark", "Dark", "color-mode")
                                ).forEach { (v, label, icon) ->
                                    MenuItem(label, icon, {
                                        menu.value = false
                                        hub.setTheme(v)
                                    }, checked = theme == v)
                                }
                            }
                        }
                    })
                }
                SectionHeader("Transcript view", color = av.fg)
                Group {
                    TRANSCRIPT_VIEWS.forEachIndexed { i, (v, label) ->
                        if (i > 0) Hairline()
                        ChoiceRow(
                            label,
                            VIEW_META[v],
                            checked = transcriptView == v,
                            onClick = { hub.setTranscriptView(v) }
                        )
                    }
                }
                SectionHeader("Transcript width", color = av.fg)
                Group {
                    ChoiceRow(
                        "Narrow",
                        "Messages keep a reading width on tablets",
                        checked = transcriptWidth != "wide",
                        onClick = { hub.setTranscriptWidth("narrow") }
                    )
                    Hairline()
                    ChoiceRow(
                        "Wide",
                        "Messages fill more of a tablet or landscape screen",
                        checked = transcriptWidth == "wide",
                        onClick = { hub.setTranscriptWidth("wide") }
                    )
                }
                SectionHeader("Code font size", color = av.fg)
                Group {
                    CODE_FONT_SIZES.forEachIndexed { i, size ->
                        if (i > 0) Hairline()
                        ChoiceRow(
                            "$size px",
                            if (size == DEFAULT_CODE_FONT) "Default" else null,
                            checked = codeFont == size,
                            onClick = { hub.setCodeFont(size) }
                        )
                    }
                }
                if (providers.size > 1) {
                    SectionHeader("Providers", color = av.fg)
                    Group {
                        providers.forEach { p ->
                            ListRow(p.label, if (p.enabled) "Ready" else p.note)
                            Hairline()
                        }
                        val menu = remember { mutableStateOf(false) }
                        ListRow(
                            "New chats",
                            providers.firstOrNull {
                                it.id == default
                            }?.label ?: default,
                            onClick = { menu.value = true },
                            trailing = {
                                Box {
                                    Chevron()
                                    Menu(menu.value, { menu.value = false }) {
                                        providers.filter { it.enabled }.forEach { p ->
                                            MenuItem(
                                                p.label,
                                                "check",
                                                {
                                                    menu.value = false
                                                    hub.setDefaultProvider(p.id)
                                                },
                                                checked = default == p.id
                                            )
                                        }
                                    }
                                }
                            }
                        )
                    }
                }
                SectionHeader("Phone", color = av.fg)
                Group {
                    ListRow(
                        "Notifications",
                        if (notify && granted) "On" else "Off",
                        toggle = Toggle(notify && granted, onChange = hub::setNotify)
                    )
                    if (notify && granted) {
                        Hairline()
                        // Each kind is its own Android channel, so the system page turns each on or off and sets its
                        // sound.
                        ListRow("Notification types", NoticeKind.entries.joinToString(", ") { it.label }, onClick = {
                            ctx.startActivity(
                                Intent(
                                    Settings.ACTION_APP_NOTIFICATION_SETTINGS
                                ).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                            )
                        }, trailing = { Chevron() })
                        Hairline()
                        val menu = remember { mutableStateOf(false) }
                        ListRow("Quiet hours", quiet.ifEmpty { "Off" }, onClick = { menu.value = true }, trailing = {
                            Box {
                                Chevron()
                                Menu(menu.value, { menu.value = false }) {
                                    (listOf("") + QUIET_HOURS).forEach { v ->
                                        MenuItem(
                                            v.ifEmpty { "Off" },
                                            "check",
                                            {
                                                menu.value = false
                                                hub.setQuietHours(v)
                                            },
                                            checked = quiet == v
                                        )
                                    }
                                }
                            }
                        })
                    }
                    Hairline()
                    ListRow("Mac address", origin, onClick = onOrigin, trailing = { Chevron() })
                }
                SectionHeader(
                    "Privacy",
                    color = av.fg,
                    action = { IconBtn("info", "About feature analytics", { dialog = "info" }) }
                )
                Group {
                    ListRow(
                        "Feature analytics",
                        if (analytics) "On" else "Off",
                        toggle = Toggle(
                            analytics,
                            enabled = !hub.readOnly
                        ) { if (it) hub.setFeatureUse(true) else dialog = "off" }
                    )
                    if (analytics || anyHidden) {
                        Hairline()
                        ListRow("Feature use", onClick = { dialog = "use" }, trailing = { Chevron() })
                    }
                }
                SectionHeader("About", color = av.fg)
                Group {
                    ListRow("Installed version", version)
                    Hairline()
                    CodexSyncRow(hub)
                }
            }
        }
    }
    when (dialog) {
        "off" -> ConfirmDialog(
            "Turn off feature analytics?",
            "The counts so far are deleted.",
            "Turn off",
            {
                dialog = ""
                hub.setFeatureUse(false)
            },
            onDismiss = { dialog = "" }
        )
        "use" -> FeatureUseSheet(hub) { dialog = "" }
        "info" -> Sheet({ dialog = "" }, "Feature analytics", full = false) {
            Group {
                ListRow(
                    "Counts per feature per day, kept on this Mac for 90 days, never sent anywhere.",
                    lines = 3
                )
            }
        }
    }
}

@Composable
private fun CodexSyncRow(hub: Hub) {
    val st by hub.codex.state.collectAsStateWithLifecycle()
    val now by rememberNow(true)
    ListRow("Codex", syncLine(st, now))
}
