package no.pradhan.agentview.nativeapp.app

import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.Menu
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.SettingsRow
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Toggle
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.setNotice

// Settings, Notifications: a switch per kind and the way to Android's own page. A switch shows what Android has for its
// channel, so the two always say the same.
@Composable
internal fun NoticeSettings(hub: Hub) {
    val on by hub.noticesOn.collectAsStateWithLifecycle()
    val granted by hub.granted.collectAsStateWithLifecycle()
    val ctx = LocalContext.current
    Column {
        if (!granted) {
            SettingsRow(
                "Turned off in Android",
                value = "Allow",
                onClick = { hub.wantsPermission.tryEmit(Unit) }
            )
        }
        NoticeKind.entries.forEach { k ->
            ListRow(k.label, toggle = Toggle(k in on) { if (!hub.setNotice(k, it)) ctx.openChannel(k) })
        }
        SettingsRow(
            "Sound and vibration",
            value = "In Android",
            onClick = {
                ctx.startActivity(
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                )
            }
        )
    }
}

private fun Context.openChannel(k: NoticeKind) = startActivity(
    Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        .putExtra(Settings.EXTRA_CHANNEL_ID, k.channel)
)

// A setting's row with a muted line under it.
@Composable
internal fun HintedRow(label: String, value: String, hint: String?, onClick: (() -> Unit)?) = Column {
    SettingsRow(label, value = value, onClick = onClick)
    if (hint != null) {
        Text(
            hint,
            Modifier.padding(horizontal = Tokens.listPad),
            style = Type.meta,
            color = palette.fgMuted
        )
    }
}

// A setting with a few choices: the row shows the current one and a tap opens them all in a menu.
// The hint is a muted line under it.
@Composable
internal fun ChoiceSetting(
    label: String,
    choices: List<Pair<String, String>>,
    current: String,
    hint: String? = null,
    onPick: (String) -> Unit
) {
    var open by remember { mutableStateOf(false) }
    Box {
        HintedRow(label, choices.firstOrNull { it.first == current }?.second.orEmpty(), hint) { open = true }
        Box(Modifier.align(Alignment.BottomEnd).padding(end = Tokens.listPad)) {
            Menu(open, { open = false }) {
                choices.forEach { (value, text) ->
                    MenuItem(text, "", {
                        open = false
                        onPick(value)
                    }, checked = value == current)
                }
            }
        }
    }
}
