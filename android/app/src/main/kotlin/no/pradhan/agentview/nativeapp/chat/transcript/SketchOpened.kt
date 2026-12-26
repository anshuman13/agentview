package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.semantics.clearAndSetSemantics
import io.github.anshuman13.tilework.Divider
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.ErrorState
import io.github.anshuman13.tilework.Loading
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.readFile
import no.pradhan.agentview.nativeapp.app.sketchLink
import no.pradhan.agentview.nativeapp.chat.design.DesignFrame
import no.pradhan.agentview.nativeapp.chat.design.FrameLook
import no.pradhan.agentview.nativeapp.chat.design.WebFrame
import no.pradhan.agentview.nativeapp.chat.design.isDarkApp
import no.pradhan.agentview.nativeapp.codex.board.figure
import no.pradhan.agentview.nativeapp.codex.board.rememberSketchDoc
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.workspace.sketchHeading
import no.pradhan.agentview.nativeapp.workspace.sketchProblem

// A sketch the chat opened: the title of its page over its top in a square, as on the Board. A tap opens it large.
@Composable
internal fun SketchOpened(hub: Hub, path: String, frame: DesignFrame = WebFrame) {
    val (load, reload) = rememberLoad(path) { hub.readFile(path) }
    val file = load.data
    val problem = file?.let { if (it.error != null) "gone" else sketchProblem(it.content.length, it.mtime, it.binary) }
    val html = file?.content?.takeIf { problem == null }
    Column(Modifier.figure().clickable(onClickLabel = "Open the sketch") { hub.link.value = sketchLink(path) }) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = Tokens.touch).padding(horizontal = Tokens.sp6),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            TileworkIcon("panels", null, Tokens.iconSm, tint = palette.fgMuted)
            OneLine(sketchHeading(html.orEmpty(), path), style = Type.callout, color = palette.fg)
        }
        Divider()
        Box(Modifier.fillMaxWidth().aspectRatio(1f).clipToBounds(), contentAlignment = Alignment.Center) {
            when {
                html != null -> {
                    val doc = rememberSketchDoc(path, html, phone = false, dark = isDarkApp(hub))
                    // The title names it, so a screen reader skips the page.
                    val whole = Modifier.fillMaxSize().clearAndSetSemantics {}
                    frame.Show(doc, remember(path) { FrameLook() }, null, whole)
                }
                problem == "large" -> EmptyState("This sketch is too large to show")
                problem != null -> EmptyState("This sketch is gone")
                load.error.isEmpty() -> Loading("Loading the sketch")
                else -> ErrorState("Could not load the sketch", small = true, raw = load.error, onRetry = reload)
            }
        }
    }
}
