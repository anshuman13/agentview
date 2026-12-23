package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import no.pradhan.agentview.nativeapp.chat.design.isDarkApp
import no.pradhan.agentview.nativeapp.net.BuildEnd
import no.pradhan.agentview.nativeapp.net.EndPart
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.LeftOver
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.av

private val THUMB = Tokens.sp16 * 2

// Screen 9: what is left for you, what you have now and what was not checked.
@Composable
internal fun ResultBody(page: BuildPage, build: EngineBuild, end: BuildEnd, modifier: Modifier = Modifier) =
    Column(modifier.verticalScroll(rememberScrollState()).padding(bottom = Tokens.sp12)) {
        Rows("Left for you", end.left, av.needsYou) { Left(page, build, it) }
        Lines(
            "Problems nobody fixed",
            end.findings.sortedByDescending { it.serious }.map { if (it.serious) "Serious: ${it.text}" else it.text }
        )
        Rows("You have", end.parts, av.fgMuted) { Part(page, build, it) }
        Lines("Not checked", end.unchecked)
        Lines("Checked", listOfNotNull(checkLine(end.check), end.checked?.ifEmpty { null }))
    }

@Composable
private fun <T> Rows(title: String, rows: List<T>, color: Color, row: @Composable (T) -> Unit) = Column {
    if (rows.isNotEmpty()) SectionHeader(title, color = color)
    rows.forEachIndexed { i, one ->
        if (i > 0) Hairline()
        row(one)
    }
}

// A task that is not done opens, so its question can be read there.
@Composable
private fun Left(page: BuildPage, build: EngineBuild, one: LeftOver) {
    val task = one.task?.takeIf { n -> build.tasks.any { it.n == n } }
    if (task == null) return ListRow(one.title, one.detail)
    ListRow(one.title, one.detail, trailing = { Chevron() }, onClick = { page.open(Body.Task, "$task") })
}

// What you can do with a part now and how to try it, with its first screen. A tap opens the part.
@Composable
private fun Part(page: BuildPage, build: EngineBuild, one: EndPart) {
    val dark = isDarkApp(page.hub)
    val shot = build.screens.filter { it.part == one.id }.firstNotNullOfOrNull {
        buildShot(page.chat, build.id, it, dark)
    }
    val says = listOfNotNull(partWord(one, build.screens), one.now, one.tryIt?.let { "Try it: $it" })
    ListRow(
        one.name.ifEmpty { build.title },
        says.joinToString("\n"),
        leading = shot?.let { { Thumb(page, it) } },
        trailing = { Chevron() },
        onClick = { page.open(Body.Part, one.id) }
    )
}

// The top of a screen, as wide as a thumbnail is.
@Composable
private fun Thumb(page: BuildPage, shot: Shot) = Box(Modifier.width(THUMB).heightIn(max = THUMB).clipToBounds()) {
    PageShot(page, shot, Modifier.wrapContentHeight(Alignment.Top, unbounded = true), small = true)
}

@Composable
private fun Lines(title: String, lines: List<String>) {
    if (lines.isEmpty()) return
    SectionHeader(title)
    Column(Modifier.padding(horizontal = Tokens.listPad), verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        lines.forEach { Text(it) }
    }
}

// Gets the build as every other bar of a build does.
@Suppress("UnusedParameter")
@Composable
internal fun ResultBar(page: BuildPage, build: EngineBuild) = TalkBar(page)
