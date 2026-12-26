package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.Chip
import io.github.anshuman13.tilework.Panel
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.net.BuildActs
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.EngineBuild

// Asks what is wrong with a built screen, and with which one when the task has several.
@Composable
internal fun SendBack(page: BuildPage, build: EngineBuild, screens: List<BuildScreen>) {
    val note = page.place.note ?: return
    if (screens.isEmpty()) return
    var picked by rememberSaveable(build.id) { mutableStateOf("") }
    // Until the next read of the build.
    var sending by remember(build) { mutableStateOf(false) }
    val screen = screens.firstOrNull { it.id == picked } ?: screens.first()
    Panel(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6)) {
        Text(
            "What is wrong with it?",
            Modifier.semantics { heading() },
            style = Type.body.copy(fontWeight = FontWeight.Medium),
            color = palette.fg
        )
        if (screens.size > 1) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
                verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
            ) {
                screens.forEach { s -> Chip(s.name, { picked = s.id }, on = s === screen) }
            }
        }
        WriteField(note, page::note, "Write what should change")
        CardFoot {
            Button("Cancel", { page.note(null) })
            Button(
                "Send",
                {
                    sending = true
                    page.tellBuild(BuildActs.sendBack(screen.id, note.trim())) { taken ->
                        if (taken) page.note(null) else sending = false
                    }
                },
                variant = ButtonVariant.Filled,
                enabled = !sending && !page.hub.readOnly && note.isNotBlank()
            )
        }
    }
}
