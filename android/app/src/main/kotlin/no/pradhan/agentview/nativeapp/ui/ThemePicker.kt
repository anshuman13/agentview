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
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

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
