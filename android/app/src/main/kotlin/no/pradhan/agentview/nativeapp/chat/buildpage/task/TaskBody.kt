package no.pradhan.agentview.nativeapp.chat.buildpage.task

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.clearAndSetSemantics
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.chat.buildpage.Body
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.MESSAGE_AGENT
import no.pradhan.agentview.nativeapp.chat.buildpage.Mark
import no.pradhan.agentview.nativeapp.chat.buildpage.PageText
import no.pradhan.agentview.nativeapp.chat.buildpage.Question
import no.pradhan.agentview.nativeapp.chat.buildpage.SendBack
import no.pradhan.agentview.nativeapp.chat.buildpage.Shot
import no.pradhan.agentview.nativeapp.chat.buildpage.ShotSize
import no.pradhan.agentview.nativeapp.chat.buildpage.TalkBar
import no.pradhan.agentview.nativeapp.chat.buildpage.TaskLine
import no.pradhan.agentview.nativeapp.chat.buildpage.Work
import no.pradhan.agentview.nativeapp.chat.buildpage.WorkMark
import no.pradhan.agentview.nativeapp.chat.buildpage.WorkRow
import no.pradhan.agentview.nativeapp.chat.buildpage.agentAt
import no.pradhan.agentview.nativeapp.chat.buildpage.builtName
import no.pradhan.agentview.nativeapp.chat.buildpage.builtScreens
import no.pradhan.agentview.nativeapp.chat.buildpage.canWrite
import no.pradhan.agentview.nativeapp.chat.buildpage.checksOf
import no.pradhan.agentview.nativeapp.chat.buildpage.drawingShot
import no.pradhan.agentview.nativeapp.chat.buildpage.homeOf
import no.pradhan.agentview.nativeapp.chat.buildpage.night.Cards
import no.pradhan.agentview.nativeapp.chat.buildpage.night.Waiting
import no.pradhan.agentview.nativeapp.chat.buildpage.night.missingTask
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.ShotFigure
import no.pradhan.agentview.nativeapp.chat.buildpage.realShot
import no.pradhan.agentview.nativeapp.chat.buildpage.rememberAsks
import no.pradhan.agentview.nativeapp.chat.buildpage.returnable
import no.pradhan.agentview.nativeapp.chat.buildpage.rowsBefore
import no.pradhan.agentview.nativeapp.chat.buildpage.sentBack
import no.pradhan.agentview.nativeapp.chat.buildpage.statesOf
import no.pradhan.agentview.nativeapp.chat.buildpage.workOf
import no.pradhan.agentview.nativeapp.chat.buildpage.workRow
import no.pradhan.agentview.nativeapp.chat.design.isDarkApp
import no.pradhan.agentview.nativeapp.chat.work.plainTitle
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.BuildTask
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.StateRing

// The page of a task while it is built and after: its text, what goes on, its own screens, how it is checked and what
// comes before it. A check or review has the same page with what it found.
@Composable
internal fun TaskBody(page: BuildPage, build: EngineBuild, n: Int, modifier: Modifier = Modifier) {
    val work = remember(build, n) { workOf(build, n) } ?: return EmptyState("The task is gone")
    val all = rememberAsks(page, build)
    val asks = all.filter { q -> q.n?.let { homeOf(build, it) } == n }
    val row = remember(build, n, asks) { workRow(build, n, asks.mapNotNull { it.n }.toSet()) } ?: return
    val task = build.tasks.firstOrNull { it.n == n }
    val dark = isDarkApp(page.hub)
    val screens = remember(build, n, dark) {
        builtScreens(page.chat, build, build.screens.filter { n in it.tasks }, dark)
    }
    val checks = remember(task) { checksOf(task?.done.orEmpty()) }
    val before = remember(build, n, all) { rowsBefore(build, n, all.mapNotNull { it.n }.toSet()) }
    val text = textOf(work, task)
    // One without a card, such as in a build that asks nothing.
    val back = remember(build, n) { sentBack(build, n) }
    val waits = waitingAt(build, n, asks)
    val free = waits.asks.size + waits.missing.size == 0
    val needs = work.needs?.text?.takeIf { free }
    val inset = Modifier.padding(horizontal = Tokens.listPad)
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = Tokens.sp12)) {
        item(key = "name") { PageText(row.name, Type.title, palette.fgStrong) }
        if (free && back.isEmpty()) item(key = "now") { Now(page, row, work) }
        if (text.isNotEmpty()) item(key = "text") { Markdown(text, inset.padding(vertical = Tokens.sp2)) }
        if (needs != null) item(key = "needs") { PageText(needs) }
        item(key = "cards") { Cards(page, build, waits) }
        item(key = "back") { SendBack(page, build, returnable(build, n)) }
        items(back, key = { "back-${it.id}" }) { SentBack(page, build, it) }
        if (screens.isNotEmpty() && back.isEmpty()) item(key = "screens") { Screens(page, screens) }
        item(key = "subtasks") { Subtasks(page, n, task?.subtasks.orEmpty(), row.mark == Mark.Working) }
        if (checks.isNotEmpty()) item(key = "done") { Checks(checks, row.mark == Mark.Done) }
        if (before.isNotEmpty()) item(key = "after") { SectionHeader("Starts after") }
        items(before, key = { "row-${it.n}" }) { TaskLine(page, it) }
    }
}

// What the task waits for you with. That its fix failed stands here too.
private fun waitingAt(build: EngineBuild, n: Int, asks: List<Question>): Waiting {
    val at = agentAt(build, n)
    val failed = build.tasks.firstOrNull { it.n == at }?.takeIf { asks.isEmpty() }
    val missing = failed?.let { missingTask(build, it, System.currentTimeMillis()) }
    return Waiting(asks, listOfNotNull(missing), build.problems.filter { it.task == n })
}

// A step has no text in the plan, so it shows what it found.
private fun textOf(work: Work, task: BuildTask?): String =
    task?.what.orEmpty().ifEmpty { if (work.step) work.notes.joinToString("\n\n") else "" }

// Only while it has a word.
@Composable
private fun Now(page: BuildPage, row: WorkRow, work: Work) {
    if (row.word != null) NowLine(row, { page.open(Body.Agent, "${work.n}") }.takeIf { work.hasAgent })
}

// How it stands. It opens the chat of its agent.
@Composable
private fun NowLine(row: WorkRow, onOpen: (() -> Unit)?) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    val open = if (onOpen == null) Modifier else Modifier.clickable(onClickLabel = "Open its chat", onClick = onOpen)
    Row(
        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4).fillMaxWidth()
            .heightIn(
                min = Tokens.touch
            ).clip(shape).background(palette.raised).border(Tokens.hairline, palette.border, shape)
            .then(open)
            .padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
        verticalAlignment = Alignment.CenterVertically
    ) {
        // The word beside it says the same.
        WorkMark(row.mark, Modifier.clearAndSetSemantics {})
        Text(row.word.orEmpty(), Modifier.weight(1f), style = Type.body, color = palette.fg)
        if (onOpen != null) TileworkIcon("chevron-right", null, Tokens.icon, tint = palette.fgMuted)
    }
}

// What is wrong with a screen that is built again, with its drawing beside the screen as it was built.
@Composable
private fun SentBack(page: BuildPage, build: EngineBuild, screen: BuildScreen) = Column {
    val back = screen.back ?: return@Column
    val dark = isDarkApp(page.hub)
    val state = back.differences.firstOrNull()?.state
    val pair = remember(build, screen, dark) {
        listOf(
            "Drawing" to drawingShot(page.chat, build.id, screen, state),
            "Built" to realShot(page.chat, build.id, screen, dark, state)
        ).mapNotNull { (side, shot) -> shot?.let { side to it } }
    }
    if (back.text.isNotEmpty()) {
        SectionHeader("What you sent back")
        PageText(back.text)
    }
    if (back.differences.isNotEmpty()) SectionHeader("What the review found")
    back.differences.forEach { PageText(it.text) }
    LazyRow(
        Modifier.padding(top = Tokens.sp4, bottom = Tokens.sp6),
        contentPadding = PaddingValues(horizontal = Tokens.listPad),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
    ) {
        items(pair, key = { (side) -> side }) { (side, shot) ->
            ShotFigure(page, shot, ShotSize.Large, side, muted = true, onClick = null)
        }
    }
}

// Named by the app they are of, or by the screen when an app has several.
@Composable
private fun Screens(page: BuildPage, screens: List<Pair<BuildScreen, Shot>>) = LazyRow(
    Modifier.padding(top = Tokens.sp4),
    contentPadding = PaddingValues(horizontal = Tokens.listPad),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
) {
    val named = screens.distinctBy { (s) -> s.app }.size < screens.size
    items(screens, key = { (s) -> s.id }) { (s, shot) ->
        val caption = builtName(if (named) s else s.copy(name = if (shot.phone) "Phone" else "Mac"))
        ShotFigure(page, shot, ShotSize.Large, caption, statesOf(s, shot), muted = true) {
            page.open(Body.Picture, s.id)
        }
    }
}

// Each is ticked once the task is done.
@Composable
private fun Checks(checks: List<String>, done: Boolean) = Column {
    SectionHeader("Done when")
    if (!done) {
        Markdown(checks.joinToString("\n") { "- $it" }, Modifier.padding(horizontal = Tokens.listPad))
    } else {
        checks.forEach {
            Row(
                Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2),
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
                verticalAlignment = Alignment.CenterVertically
            ) {
                StateRing(RingState.Done)
                Markdown(it, Modifier.weight(1f))
            }
        }
    }
}

// What you write goes to its agent while it takes words, else to the chat. A built screen can be sent back.
@Composable
internal fun TaskBar(page: BuildPage, build: EngineBuild, n: Int) {
    val agent = agentAt(build, n)
    val work = remember(build, agent) { workOf(build, agent) }
    if (work != null && work.hasAgent && canWrite(build, work)) {
        return TalkBar(page, MESSAGE_AGENT, { page.open(Body.Agent, "$agent") })
    }
    val name = build.tasks.firstOrNull { it.n == n }?.let { plainTitle(it.text) }
    val canReturn = page.place.note == null && returnable(build, n).isNotEmpty()
    TalkBar(page, "", if (name == null) page::talk else ({ page.talkAbout("Task \u201c$name\u201d: ") })) {
        if (canReturn) Button("Send back", { page.note("") }, enabled = !page.hub.readOnly)
    }
}
