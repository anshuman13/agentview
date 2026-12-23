package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.submit
import no.pradhan.agentview.nativeapp.chat.design.DESIGN_STATES
import no.pradhan.agentview.nativeapp.chat.design.Spot
import no.pradhan.agentview.nativeapp.chat.design.StateMenu
import no.pradhan.agentview.nativeapp.chat.design.isDarkApp
import no.pradhan.agentview.nativeapp.chat.design.shownState
import no.pradhan.agentview.nativeapp.chat.work.plainTitle
import no.pradhan.agentview.nativeapp.chat.work.rememberMinutes
import no.pradhan.agentview.nativeapp.codex.meetingWhen
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.BuildTask
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.PlanPart
import no.pradhan.agentview.nativeapp.net.PlanScreen
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural

// Screen 2: a part of the plan, with spots to point at on its drawings. A swipe goes to the next part.
@Composable
internal fun PlanPartBody(page: BuildPage, plan: BuildPlan, part: PlanPart, modifier: Modifier = Modifier) {
    val parts by rememberUpdatedState(plan.parts)
    val shown by rememberUpdatedState(part.id)
    val pager = rememberPagerState(plan.parts.indexOf(part).coerceAtLeast(0)) { parts.size }
    // A changed plan can have its parts in another order.
    LaunchedEffect(pager, plan.parts) {
        val at = parts.indexOfFirst { it.id == shown }
        if (at >= 0 && at != pager.currentPage) pager.scrollToPage(at)
        snapshotFlow { pager.settledPage }.collect { now ->
            parts.getOrNull(now)?.let {
                page.notes.slide = it.id
                if (it.id != shown) page.swap(Body.Part, it.id)
            }
        }
    }
    LaunchedEffect(plan) { page.notes.settle() }
    DisposableEffect(part.id) { onDispose { page.notes.keep() } }
    HorizontalPager(
        pager,
        modifier,
        verticalAlignment = Alignment.Top,
        key = { parts.getOrNull(it)?.id ?: it }
    ) { at -> parts.getOrNull(at)?.let { PlanPartPage(page, plan, it) } }
}

@Composable
private fun PlanPartPage(page: BuildPage, plan: BuildPlan, part: PlanPart) = Column(
    Modifier.fillMaxSize().verticalScroll(rememberScrollState())
) {
    Spacer(Modifier.padding(top = Tokens.sp2))
    part.screens.forEach { s -> key(s.id) { PlanPicture(page, plan, part, s) } }
    if (part.notice.isNotEmpty()) PageText(part.notice)
    if (part.tasks.isNotEmpty()) SectionHeader("Tasks")
    part.tasks.forEach { PairRow(plainTitle(it.name), if (it.first) "First" else "") }
    if (part.proof.isNotEmpty()) {
        SectionHeader("Proved by")
        PageText(part.proof, Type.footnote, av.fgMuted)
    }
    Spacer(Modifier.padding(bottom = Tokens.sp8))
}

// The drawing of a screen, or how it is today and what changes on it.
@Composable
private fun PlanPicture(page: BuildPage, plan: BuildPlan, part: PlanPart, s: PlanScreen) = Column {
    val first = planShot(page.chat, plan, s)
    val drawn = s.versions.firstOrNull { it.version == s.version }?.takeIf { first?.isDrawing == true }
    var picked by rememberSaveable { mutableStateOf(DESIGN_STATES.first()) }
    val state = drawn?.let { shownState(it, picked) } ?: picked
    if (first != null) {
        val canPoint = drawn != null && !page.hub.readOnly && !plan.started
        val point = { spot: Spot -> page.notes.tap(part, s, state, spot) }
        PageShot(
            page,
            first.copy(state = state),
            Modifier.padding(horizontal = Tokens.listPad),
            whole = true,
            pins = page.notes.pins(s, state),
            onSpot = point.takeIf { canPoint }
        )
    }
    val name = s.name.takeIf { part.screens.size > 1 || first == null }
    val today = TODAY.takeIf { first != null && drawn == null }
    Caption(listOfNotNull(name, today).joinToString(" \u00b7 "), drawn?.states.orEmpty(), state) { picked = it }
    if (drawn == null && s.why.isNotEmpty()) PageText(s.why)
    Spacer(Modifier.padding(top = Tokens.sp2))
}

// What the picture is, and the states a drawing can be shown in.
@Composable
private fun Caption(text: String, states: List<String>, state: String, onState: (String) -> Unit) {
    if (text.isEmpty() && states.size < 2) return
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(text, Modifier.weight(1f), style = Type.footnote, color = av.fgMuted)
        StateMenu(states, state, onState)
    }
}

@Composable
internal fun PlanPartBar(page: BuildPage, plan: BuildPlan, part: PlanPart) {
    if (plan.started) return TalkBar(page)
    val notes = page.notes
    val spot = notes.writingOn(part)
    val unsent = notes.unsent(part)
    Column {
        plan.waits?.let { PageText(it, Type.footnote, av.fgMuted) }
        if (spot != null) SpotLine(spot, notes::drop)
        val hint = when {
            spot != null -> "What should change at ${spot.n}?"
            unsent > 0 -> "Send ${plural(unsent, "note")}, or add to it"
            else -> "What should change?"
        }
        WriteBar(page, part.id, hint, alone = spot == null && unsent > 0, typed = notes.typedOn(part)) { text, done ->
            notes.send(part, text, done)
        }
    }
}

// Which spot the box is about, with a way out.
@Composable
private fun SpotLine(spot: SpotNote, onDrop: () -> Unit) = Row(
    Modifier.fillMaxWidth().padding(start = Tokens.listPad, end = Tokens.sp2),
    verticalAlignment = Alignment.CenterVertically
) {
    val at = if (spot.under.isEmpty()) "Note ${spot.n}" else "Note ${spot.n} on \u201c${spot.under}\u201d"
    OneLine(at, Modifier.weight(1f), style = Type.footnote, color = av.fgMuted)
    IconBtn("close", "Remove this note", onDrop)
}

// Screen 4: a part of the build, with what works now and its tasks.
@Composable
internal fun BuildPartBody(page: BuildPage, build: EngineBuild, part: BuildPart, modifier: Modifier = Modifier) =
    Column(modifier.verticalScroll(rememberScrollState())) {
        Spacer(Modifier.padding(top = Tokens.sp2))
        val screens = build.screens.filter { it.part == part.id }
        screens.forEach { s -> key(s.id) { BuildPicture(page, build, s, named = screens.size > 1) } }
        if (part.works.isNotEmpty()) SectionHeader("Works now")
        part.works.forEach { PageText(it) }
        val tasks = build.tasks.filter { it.n in part.tasks }
        if (tasks.isNotEmpty()) SectionHeader("Tasks")
        tasks.forEach { TaskLine(page, it) }
        Spacer(Modifier.padding(bottom = Tokens.sp8))
    }

@Composable
private fun BuildPicture(page: BuildPage, build: EngineBuild, s: BuildScreen, named: Boolean) {
    val dark = isDarkApp(page.hub)
    val real = realShot(page.chat, build.id, s, dark)
    val shot = real ?: buildShot(page.chat, build.id, s, dark) ?: return
    PageShot(page, shot, Modifier.padding(horizontal = Tokens.listPad), whole = true)
    val what = when {
        real != null -> "Real screen, ${meetingWhen(real.at.toLong(), System.currentTimeMillis())}"
        shot.isDrawing -> "Drawing"
        else -> "Before the build"
    }
    PageText(listOfNotNull(s.name.takeIf { named }, what).joinToString(" \u00b7 "), Type.footnote, av.fgMuted)
}

// A task that asks opens its question, any other one its agent.
@Composable
private fun TaskLine(page: BuildPage, task: BuildTask) {
    val asks = task.state == "blocked"
    val time = rememberMinutes(task.tries.lastOrNull { it.end == null }?.start, null)
    val color = when (task.state) {
        "done" -> av.ok
        "blocked" -> av.needsYou
        else -> av.fgMuted
    }
    PairRow(
        plainTitle(task.text),
        listOf(taskWord(task.state), time).filter { it.isNotEmpty() }.joinToString(" \u00b7 "),
        color
    ) {
        page.open(if (asks) Body.Question else Body.Task, "${task.n}")
    }
}

// Goes to the chat with the part's name, and opens the conversation for the answer.
@Composable
internal fun BuildPartBar(page: BuildPage, build: EngineBuild, part: BuildPart) =
    WriteBar(page, "${build.id} ${part.id}", "Message about this part") { text, done ->
        val about = "About the part \u201c${part.name.ifEmpty { build.title }}\u201d of the build: $text"
        page.hub.submit(about, steer = false, saved = text) { page.hub.useAgain(page.chat, text) }
        done(true)
    }
