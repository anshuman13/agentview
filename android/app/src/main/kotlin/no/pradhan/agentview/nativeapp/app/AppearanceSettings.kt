package no.pradhan.agentview.nativeapp.app

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalConfiguration
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.setCodeFont
import no.pradhan.agentview.nativeapp.app.hub.setCodeWrap
import no.pradhan.agentview.nativeapp.app.hub.setTranscriptText
import no.pradhan.agentview.nativeapp.app.hub.setTranscriptView
import no.pradhan.agentview.nativeapp.app.hub.setTranscriptWidth
import no.pradhan.agentview.nativeapp.chat.transcript.TRANSCRIPT_VIEWS
import no.pradhan.agentview.nativeapp.ui.CODE_FONT_SIZES
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.TextSize
import no.pradhan.agentview.nativeapp.ui.Toggle
import no.pradhan.agentview.nativeapp.ui.codeWrap
import no.pradhan.agentview.nativeapp.ui.transcriptText

private val WIDTHS = listOf("narrow" to "Narrow", "wide" to "Wide")

// Settings, Text and code: how chats and code read. The transcript's width is there only on a screen that has room for
// more than one.
@Composable
internal fun AppearanceSettings(hub: Hub) {
    val view by hub.transcriptView.collectAsStateWithLifecycle()
    val width by hub.transcriptWidth.collectAsStateWithLifecycle()
    val codeFont by hub.codeFont.collectAsStateWithLifecycle()
    Column {
        GroupHeading("Chats")
        ChoiceSetting("Text size", TextSize.entries.map { it.key to it.label }, transcriptText.key) { key ->
            hub.setTranscriptText(TextSize.entries.first { it.key == key })
        }
        ChoiceSetting("Transcript view", TRANSCRIPT_VIEWS, view, onPick = hub::setTranscriptView)
        if (LocalConfiguration.current.screenWidthDp >= RAIL_MIN_DP) {
            ChoiceSetting("Transcript width", WIDTHS, width, onPick = hub::setTranscriptWidth)
        }
        GroupHeading("Code")
        ChoiceSetting("Code size", CODE_FONT_SIZES.map { "$it" to "$it px" }, "$codeFont") {
            hub.setCodeFont(it.toInt())
        }
        ListRow("Wrap long lines", toggle = Toggle(codeWrap, onChange = hub::setCodeWrap))
    }
}
