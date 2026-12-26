package no.pradhan.agentview.nativeapp.chat.design

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.Hairline
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.aboveSnacks
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.pathAct

private class PathText(val id: String, val title: String, val text: String)

// The words of desktop/app/src/design/step/choice.rs.
private val PATHS = listOf(
    PathText("design", "Design first", "A new page, or parts of a page move. You approve versions before the spec."),
    PathText(
        "picture",
        "Picture at the end",
        "A change inside a page that keeps its layout, such as a label, an icon or one more row. " +
            "You see before and after."
    ),
    PathText("none", "No design", "No screen changes, such as sync, speed or a server fix.")
)

private const val CHOICE_FOOT =
    "If a build without design ends up adding a screen, it stops and shows you that screen first."

// How the build starts: the path the build picked with its reason, or another one after Change.
@Composable
internal fun DesignChoice(hub: Hub, facts: DesignFacts, modifier: Modifier = Modifier) {
    val d = facts.design
    var path by rememberSaveable(d.run, d.path) { mutableStateOf(d.path ?: PATHS.first().id) }
    var choosing by rememberSaveable(d.run, d.path) { mutableStateOf(d.path == null) }
    var sent by remember(d.at) { mutableStateOf(false) }
    Column(modifier) {
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Tokens.listPad),
            verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
        ) {
            val screens = countedScreens(d.screens)
            if (screens.isNotEmpty()) Text(screens, style = Type.headline)
            // Without a list of screens the reason says why nothing is picked.
            if (d.path == null) Text(d.reason, style = Type.subheadline, color = palette.fgMuted)
            PATHS.forEach { p ->
                PathOption(p, choiceLabel(d, p.id), p.id == path, choosing) { path = p.id }
            }
            Text(CHOICE_FOOT, style = Type.footnote, color = palette.fgMuted)
        }
        Hairline()
        Row(
            Modifier.aboveSnacks(hub.shell.snackFloor).fillMaxWidth()
                .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            if (!choosing) Button("Change", { choosing = true })
            Button(
                startLabel(path),
                {
                    sent = true
                    hub.answer(facts, pathAct(path)) { sent = it }
                },
                Modifier.weight(1f),
                variant = ButtonVariant.Filled,
                enabled = !hub.readOnly && !sent && !facts.running,
                fill = true
            )
        }
    }
}

@Composable
private fun PathOption(path: PathText, label: String?, on: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    Column(
        Modifier.fillMaxWidth().clip(shape).background(if (on) palette.selected else palette.groupCard)
            .border(Tokens.hairline, if (on) palette.fg else palette.border, shape)
            .selectable(on, enabled, Role.RadioButton, onClick = onClick)
            .padding(Tokens.sp8),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        Text(path.title, style = Type.headline)
        if (on && label != null) Text(label, style = Type.footnote, color = palette.fgMuted)
        Text(path.text, style = Type.subheadline, color = palette.fgMuted)
    }
}
