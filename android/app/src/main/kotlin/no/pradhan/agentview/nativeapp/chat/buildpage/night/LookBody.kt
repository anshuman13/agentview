package no.pradhan.agentview.nativeapp.chat.buildpage.night

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.chat.buildpage.Body
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.LOOK
import no.pradhan.agentview.nativeapp.chat.buildpage.LOOKING
import no.pradhan.agentview.nativeapp.chat.buildpage.Mark
import no.pradhan.agentview.nativeapp.chat.buildpage.PageText
import no.pradhan.agentview.nativeapp.chat.buildpage.QuestionPanel
import no.pradhan.agentview.nativeapp.chat.buildpage.WorkLine
import no.pradhan.agentview.nativeapp.chat.buildpage.WorkMark
import no.pradhan.agentview.nativeapp.chat.buildpage.lookRow
import no.pradhan.agentview.nativeapp.chat.buildpage.rememberAsks
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.EngineBuild

private val PLACES = listOf("The built app", "What the reviews found", "Open tasks on the Board")

// The page of the search for more work: its prompt, where it looks and what came of it. A search says only at its end
// what it found, so while one runs it looks at all of its places.
@Composable
internal fun LookBody(page: BuildPage, build: EngineBuild, modifier: Modifier = Modifier) {
    val own = build.steps.filter { it.kind == LOOK }.map { it.n }
    val asks = rememberAsks(page, build).filter { it.n in own }
    val looks = lookRow(build, emptySet()) != null
    val found = build.parts.filter { it.found != null }
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = Tokens.sp12)) {
        item(key = "name") { PageText(LOOKING, Type.title, palette.fgStrong) }
        item(key = "text") {
            PageText("When your own features are built or wait for you, an agent looks for more with this prompt.")
        }
        build.more?.let { item(key = "prompt") { Prompt(it) } }
        item(key = "asks") { QuestionPanel(page, build, asks) }
        item(key = "places") { SectionHeader("What it looked at") }
        items(PLACES) { name ->
            val word = if (looks) "Looking" else null
            WorkLine(name, word, null) { WorkMark(if (looks) Mark.Working else Mark.Done, it) }
        }
        if (found.isNotEmpty()) item(key = "did") { SectionHeader("What it did with it") }
        items(found, key = { "found-${it.id}" }) { Did(it) { page.open(Body.Part, it.id) } }
    }
}

@Composable
private fun Prompt(text: String) = Text(
    text,
    Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6).fillMaxWidth()
        .clip(RoundedCornerShape(Tokens.radiusLg)).background(palette.hover)
        .padding(horizontal = Tokens.sp8, vertical = Tokens.sp6),
    style = Type.body,
    color = palette.fg
)

@Composable
private fun Did(part: BuildPart, onOpen: () -> Unit) = Column(
    Modifier.fillMaxWidth().clickable(onClick = onOpen).heightIn(min = Tokens.touch)
        .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
) {
    Text(part.name, style = Type.body.copy(fontWeight = FontWeight.Medium), color = palette.fg)
    Text(didWith(part), style = Type.footnote, color = palette.fgMuted)
}
