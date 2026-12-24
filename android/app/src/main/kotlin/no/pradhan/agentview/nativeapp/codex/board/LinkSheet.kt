package no.pradhan.agentview.nativeapp.codex.board

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.clearAndSetSemantics
import no.pradhan.agentview.nativeapp.chat.buildpage.shrunk
import no.pradhan.agentview.nativeapp.chat.design.FrameLook
import no.pradhan.agentview.nativeapp.chat.design.WebFrame
import no.pradhan.agentview.nativeapp.chat.design.isDarkApp
import no.pradhan.agentview.nativeapp.ui.CloseHeader
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.LoadState
import no.pradhan.agentview.nativeapp.ui.PageSheet
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.keepScrollInside
import no.pradhan.agentview.nativeapp.ui.rememberLoad

private val SPACES = Regex("\\s+")

// Every word is in the name of the screen or in its design's.
fun matches(l: LinkableSketch, query: String): Boolean {
    val text = "${l.name} ${l.title} ${l.slug}".lowercase()
    return query.lowercase().split(SPACES).all { it in text }
}

// The designs of the task's project, newest first, with a small picture of each and a search.
@Composable
internal fun LinkSheet(work: TaskWork, onDismiss: () -> Unit) = PageSheet(onDismiss) {
    var query by rememberSaveable { mutableStateOf("") }
    val (load, reload) = rememberLoad(work.sketches.owner) { work.sketches.designs().getOrThrow() }
    val found = remember(load.data, query) { load.data.orEmpty().filter { matches(it, query) } }
    Column(Modifier.fillMaxHeight()) {
        CloseHeader("Link a sketch", onDismiss, title = true)
        SearchField(query, { query = it }, "Search designs")
        LoadState("the designs", load, reload)
        when {
            load.data == null -> Unit
            load.data.isEmpty() -> EmptyState("This project has no designs yet")
            found.isEmpty() -> EmptyState("No design has that name")
            else -> LazyColumn(Modifier.weight(1f).keepScrollInside()) {
                items(found, key = { "${it.slug}/${it.screen}" }) { l ->
                    ListRow(l.name, l.title, leading = { SmallPicture(work, l) }, onClick = { work.link(l) })
                }
            }
        }
    }
}

// The top of the newest version. The row names it, so a screen reader skips the page.
@Composable
private fun SmallPicture(work: TaskWork, l: LinkableSketch) {
    val name = "${l.slug}/${l.screen}/${l.version}"
    val shape = RoundedCornerShape(Tokens.radiusSm)
    Box(
        Modifier.size(Tokens.size2xl * 2, Tokens.touch).clip(shape).border(Tokens.hairline, av.borderCard, shape)
            .clearAndSetSemantics {}
    ) {
        val (load) = rememberLoad(name, l.at) { work.sketches.newest(l) }
        val html = load.data ?: return@Box
        val doc = rememberSketchDoc(name, html, l.app == "phone", isDarkApp(work.hub))
        WebFrame.Show(doc, remember(name) { FrameLook() }, null, Modifier.shrunk())
    }
}
