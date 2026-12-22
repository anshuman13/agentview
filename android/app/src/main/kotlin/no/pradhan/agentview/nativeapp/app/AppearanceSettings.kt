package no.pradhan.agentview.nativeapp.app

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.setCodeFont
import no.pradhan.agentview.nativeapp.app.hub.setCodeWrap
import no.pradhan.agentview.nativeapp.app.hub.setTheme
import no.pradhan.agentview.nativeapp.app.hub.setTranscriptText
import no.pradhan.agentview.nativeapp.app.hub.setTranscriptView
import no.pradhan.agentview.nativeapp.app.hub.setTranscriptWidth
import no.pradhan.agentview.nativeapp.chat.transcript.TRANSCRIPT_VIEWS
import no.pradhan.agentview.nativeapp.chat.transcript.VIEW_NOTE
import no.pradhan.agentview.nativeapp.ui.CODE_FONT_SIZES
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.SettingsRow
import no.pradhan.agentview.nativeapp.ui.TextSize
import no.pradhan.agentview.nativeapp.ui.ThemePicker
import no.pradhan.agentview.nativeapp.ui.Toggle
import no.pradhan.agentview.nativeapp.ui.codeWrap
import no.pradhan.agentview.nativeapp.ui.transcriptText

private val WIDTHS = listOf("narrow" to "Narrow", "wide" to "Wide")

// Settings, Appearance: a card for the colour mode, one for chats and one for code.
@Composable
internal fun AppearanceSettings(hub: Hub) {
    val theme by hub.theme.collectAsStateWithLifecycle()
    val view by hub.transcriptView.collectAsStateWithLifecycle()
    val width by hub.transcriptWidth.collectAsStateWithLifecycle()
    val codeFont by hub.codeFont.collectAsStateWithLifecycle()
    Column {
        SectionHeader("Colour mode")
        Group { ThemePicker(theme, hub::setTheme) }
        SectionHeader("Chats")
        Group {
            ChoiceSetting("Text size", TextSize.entries.map { it.key to it.label }, transcriptText.key) { key ->
                hub.setTranscriptText(TextSize.entries.first { it.key == key })
            }
            Hairline()
            ChoiceSetting("Transcript view", TRANSCRIPT_VIEWS, view, VIEW_NOTE[view], hub::setTranscriptView)
            Hairline()
            ChoiceSetting("Transcript width", WIDTHS, width, "On tablets and in landscape", hub::setTranscriptWidth)
        }
        SectionHeader("Code")
        Group {
            SettingsRow("Wrap long lines in code", toggle = Toggle(codeWrap, onChange = hub::setCodeWrap))
            Hairline()
            ChoiceSetting("Code font size", CODE_FONT_SIZES.map { "$it" to "$it px" }, "$codeFont") {
                hub.setCodeFont(it.toInt())
            }
        }
    }
}
