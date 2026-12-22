package no.pradhan.agentview.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import no.pradhan.agentview.nativeapp.ui.colors.AvColors
import no.pradhan.agentview.nativeapp.ui.colors.DarkColors
import no.pradhan.agentview.nativeapp.ui.colors.LightColors
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

// A day picker; DatePicker counts in UTC midnights, so the day goes in and comes out as a LocalDate.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DateDialog(
    initial: LocalDate,
    confirm: String,
    dismiss: String,
    onConfirm: (LocalDate?) -> Unit,
    onDismissButton: () -> Unit,
    onDismiss: () -> Unit
) {
    val picker =
        rememberDatePickerState(
            initialSelectedDateMillis = initial.atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli()
        )
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            DisableSelection {
                Button(confirm, {
                    onConfirm(
                        picker.selectedDateMillis?.let {
                            Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()
                        }
                    )
                }, variant = ButtonVariant.Plain, size = ButtonSize.Sm)
            }
        },
        dismissButton = {
            DisableSelection { Button(dismiss, onDismissButton, variant = ButtonVariant.Plain, size = ButtonSize.Sm) }
        },
    ) { DisableSelection { DatePicker(picker) } }
}

// A 24-hour time picker on the app's raised surface.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TimeDialog(
    title: String,
    hour: Int,
    minute: Int,
    confirm: String,
    dismiss: String,
    onConfirm: (Int, Int) -> Unit,
    onDismissButton: () -> Unit,
    onDismiss: () -> Unit
) {
    val time = rememberTimePickerState(initialHour = hour, initialMinute = minute, is24Hour = true)
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = av.raised,
        shape = RoundedCornerShape(Tokens.radiusLg),
        title = { DisableSelection { Text(title, style = Type.headline, color = av.fg) } },
        text = { DisableSelection { TimePicker(time) } },
        confirmButton = {
            DisableSelection {
                Button(
                    confirm,
                    { onConfirm(time.hour, time.minute) },
                    variant = ButtonVariant.Plain,
                    size = ButtonSize.Sm
                )
            }
        },
        dismissButton = {
            DisableSelection { Button(dismiss, onDismissButton, variant = ButtonVariant.Plain, size = ButtonSize.Sm) }
        },
    )
}

private val THEMES = listOf(
    Triple("", "System", listOf(LightColors, DarkColors)),
    Triple("light", "Light", listOf(LightColors)),
    Triple("dark", "Dark", listOf(DarkColors)),
)
private val PREVIEW_H = 96.dp
private const val PROMPT_SHARE = 0.6f
private const val LAST_LINE_SHARE = 0.7f

// The colour mode as three small previews of a chat, each drawn in its own theme; System is half of each.
@Composable
fun ThemePicker(theme: String, onPick: (String) -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().selectableGroup().padding(Tokens.sp6),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        THEMES.forEach { (value, label, looks) ->
            Choice(label, looks, theme == value, { onPick(value) }, Modifier.weight(1f))
        }
    }
}

@Composable
private fun Choice(
    label: String,
    looks: List<AvColors>,
    on: Boolean,
    onPick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    Column(
        modifier.clip(shape).selectable(on, role = Role.RadioButton, onClick = onPick).padding(Tokens.sp2),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        val edge = if (on) av.accent else av.borderStrong
        Row(
            Modifier.fillMaxWidth().height(PREVIEW_H).clip(shape)
                .border(if (on) Tokens.strokeBold else Tokens.hairline, edge, shape)
        ) { looks.forEach { Preview(it, Modifier.weight(1f)) } }
        Text(label, style = Type.callout, color = if (on) av.fg else av.fgMuted)
    }
}

@Composable
private fun Preview(c: AvColors, modifier: Modifier = Modifier) {
    Column(
        modifier.fillMaxHeight().background(c.bg).padding(Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
            Box(
                Modifier.fillMaxWidth(PROMPT_SHARE).height(Tokens.sp8).clip(RoundedCornerShape(Tokens.radiusSm))
                    .background(c.sunken)
            )
        }
        Line(c.fgMuted)
        Line(c.fgMuted)
        Line(c.fgMuted, LAST_LINE_SHARE)
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
            Box(Modifier.fillMaxWidth().height(Tokens.sp6).clip(CircleShape).background(c.raised))
        }
    }
}

@Composable
private fun Line(color: Color, share: Float = 1f) =
    Box(Modifier.fillMaxWidth(share).height(Tokens.sp2).clip(CircleShape).background(color))
