package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import no.pradhan.agentview.nativeapp.chat.design.isDarkApp
import no.pradhan.agentview.nativeapp.chat.work.rememberMinutes
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.thread.dayLine
import no.pradhan.agentview.nativeapp.codex.thread.sameDay
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.BuildTask
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.BarPart
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.PartBar
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

private val THUMB_WIDE = Tokens.touch + Tokens.sp8
private const val DRAWN_ALPHA = 0.45f

// Screen 3: what is new since you last looked, then a row per part, the steps after the last task and the history.
@Composable
internal fun RunningBody(page: BuildPage, build: EngineBuild, modifier: Modifier = Modifier) {
    NoteLook(page)
    var history by rememberSaveable(build.id) { mutableStateOf(false) }
    val new = remember(build, page.since) { newSince(build, page.since) }
    val groups = remember(build, new) { partGroups(build, new) }
    Column(modifier.verticalScroll(rememberScrollState())) {
        AsksRows(page, build)
        if (new.isNotEmpty()) SectionHeader(newLabel(page.since, build.startedAt))
        new.forEachIndexed { i, one -> if (i == 0) Newest(page, build, one) else NewRow(page, build, one) }
        groups.forEach { (group, parts) ->
            SectionHeader(group.label)
            parts.forEachIndexed { i, part ->
                if (i > 0) Hairline()
                PartRow(page, build, part)
            }
        }
        StepRows(page, build)
        SectionHeader("History")
        ListRow(build.now.ifEmpty { "What the build did" }, trailing = { Chevron() }, onClick = { history = true })
    }
    if (history) HistorySheet(page, build) { history = false }
}

@Composable
internal fun RunningBar(page: BuildPage) = TalkBar(page)

private fun newLabel(since: Long, start: Long): String {
    val now = System.currentTimeMillis()
    return when {
        since <= start -> "Done so far"
        sameDay(since, now) -> "New since ${clock(since)}"
        else -> "New since ${dayLine(since, now)}"
    }
}

@Composable
private fun AsksRows(page: BuildPage, build: EngineBuild) {
    val asks = questions(build)
    if (asks.isEmpty()) return
    SectionHeader("Needs you", color = av.needsYou)
    asks.forEachIndexed { i, one ->
        if (i > 0) Hairline()
        ListRow(
            one.needs.text.ifEmpty { one.title },
            one.title.takeIf { one.needs.text.isNotEmpty() },
            trailing = { Chevron() },
            onClick = { page.open(Body.Question, one.id) }
        )
    }
}

private fun nameOf(build: EngineBuild, part: BuildPart) = part.name.ifEmpty { build.title }

// Its real screen as wide as the page, else only the words.
@Composable
private fun Newest(page: BuildPage, build: EngineBuild, new: NewPart) = Column(
    Modifier.fillMaxWidth().clickable(onClickLabel = "Open the part") { page.open(Body.Part, new.part.id) }
        .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
) {
    val dark = isDarkApp(page.hub)
    val shot = new.screen?.let { realShot(page.chat, build.id, it, dark) }
    if (shot != null) PageShot(page, shot, Modifier.padding(bottom = Tokens.sp6))
    Text(nameOf(build, new.part), style = Type.headline, color = av.fg)
    new.works.forEach { Text(it, style = Type.meta, color = av.metaFg) }
}

@Composable
private fun NewRow(page: BuildPage, build: EngineBuild, new: NewPart) = Column {
    Hairline()
    ListRow(
        nameOf(build, new.part),
        new.works.joinToString("\n"),
        leading = new.screen?.let { { Thumb(page, build, it) } },
        onClick = { page.open(Body.Part, new.part.id) }
    )
}

@Composable
private fun PartRow(page: BuildPage, build: EngineBuild, part: BuildPart) {
    val tasks = remember(build, part) { tasksOf(build, part) }
    val time = rememberMinutes(workingSince(tasks), null)
    val screen = build.screens.firstOrNull { it.part == part.id }
    ListRow(
        nameOf(build, part),
        partLine(tasks),
        leading = screen?.let { { Thumb(page, build, it) } },
        trailing = if (time.isEmpty()) null else ({ Text(time, style = Type.meta, color = av.fgMuted) }),
        below = if (tasks.isEmpty()) null else ({ Segments(tasks) }),
        onClick = { page.open(Body.Part, part.id) }
    )
}

// The top of a screen, faint while it is only drawn.
@Composable
private fun Thumb(page: BuildPage, build: EngineBuild, screen: BuildScreen) {
    val shot = buildShot(page.chat, build.id, screen, isDarkApp(page.hub)) ?: return
    Box(
        Modifier.width(THUMB_WIDE).height(Tokens.touch).clip(RoundedCornerShape(Tokens.radius))
            .alpha(if (screen.real == null) DRAWN_ALPHA else 1f).clearAndSetSemantics {}
    ) {
        PageShot(page, shot, Modifier.wrapContentHeight(Alignment.Top, unbounded = true), small = true)
    }
}

// A piece per task.
@Composable
private fun Segments(tasks: List<BuildTask>) {
    val done = tasks.count { it.state == "done" }
    PartBar(
        tasks.map { BarPart(segmentColor(it), 1f) },
        Modifier.height(Tokens.sp2).clearAndSetSemantics { contentDescription = "$done of ${tasks.size} tasks done" }
    )
}

@Composable
private fun segmentColor(t: BuildTask): Color = when {
    t.state == "done" -> av.ok
    t.state == "blocked" -> av.needsYou
    isActive(t) -> av.fg
    else -> av.selected
}

// The check, review and comparison after the last task.
@Composable
private fun StepRows(page: BuildPage, build: EngineBuild) {
    if (build.steps.isEmpty()) return
    SectionHeader("Final check")
    build.steps.forEachIndexed { i, step ->
        if (i > 0) Hairline()
        ListRow(
            step.name,
            listOfNotNull(taskWord(step.state), step.problem).joinToString(" \u00b7 "),
            trailing = { Chevron() },
            onClick = { page.open(Body.Task, step.n.toString()) }
        )
    }
}
