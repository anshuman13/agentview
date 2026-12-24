package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Tokens

// The main button of what is finished. The build knows no address of the built app, so it says where to find and try
// it.
@Composable
internal fun OpenIt(tried: Tried) {
    var open by rememberSaveable { mutableStateOf(false) }
    Button("Open it", { open = true }, variant = ButtonVariant.Filled)
    if (!open) return
    Sheet({ open = false }, "Open it", full = false) {
        Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
            tried.features.forEach { (name, text) ->
                if (tried.features.size > 1) SectionHeader(name)
                Markdown(text)
            }
            Lines("Left for you", tried.left)
            Lines("Not checked", tried.unchecked)
        }
    }
}

@Composable
private fun Lines(title: String, lines: List<String>) {
    if (lines.isEmpty()) return
    SectionHeader(title)
    Markdown(lines.joinToString("\n") { "- $it" })
}
