package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.AppTabs
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.BehaviourLine
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.CHANGE
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.PHONE_APP
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.ShotFigure
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.behaviours
import no.pradhan.agentview.nativeapp.chat.design.isDarkApp
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Stage
import no.pradhan.agentview.nativeapp.ui.StageMark
import no.pradhan.agentview.nativeapp.ui.StateRing
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The page of a feature that is built: the page of its plan, with what it asks you first and how far each task is.
@Composable
internal fun FeatureBody(page: BuildPage, build: EngineBuild, part: BuildPart, modifier: Modifier = Modifier) {
    val dark = isDarkApp(page.hub)
    val asks = asksOf(build, part, rememberAsks(page, build))
    val rows = remember(build, part, asks) { workRows(build, part, asks.mapNotNull { it.n }.toSet()) }
    val screens = remember(build, part, dark) { builtScreens(page.chat, build, part, dark) }
    // The plan tells more of a build with one feature.
    val plan = page.plan?.takeIf { it.slug == build.plan && onlyFeature(build) != null }
    val lines = remember(plan) { plan?.let(::behaviours).orEmpty() }
    val text = plan?.goal ?: part.text
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = Tokens.sp12)) {
        if (text.isNotEmpty()) item(key = "text") { PageText(text) }
        item(key = "asks") { QuestionPanel(page, build, asks) }
        if (screens.isNotEmpty()) item(key = "looks") { Looks(page, build, screens) }
        items(rows, key = { "row-${it.n}" }) { WorkLine(it) { page.open(Body.Task, "${it.n}") } }
        if (lines.isNotEmpty()) item(key = "behaves") { SectionHeader("How it behaves") }
        items(lines) { BehaviourLine(it) }
    }
}

@Composable
private fun Looks(page: BuildPage, build: EngineBuild, screens: List<Pair<BuildScreen, Shot>>) = Column {
    val both = screens.distinctBy { (s) -> s.app }.size > 1
    var app by rememberSaveable(build.id) { mutableStateOf(PHONE_APP) }
    SectionHeader("How it looks", action = if (both) ({ AppTabs(app) { app = it } }) else null)
    Screens(page, build, if (both) screens.filter { (s) -> s.app == app } else screens)
}

// The screens beside each other. One opens the first task that changes it.
@Composable
private fun Screens(page: BuildPage, build: EngineBuild, screens: List<Pair<BuildScreen, Shot>>) = LazyRow(
    Modifier.padding(bottom = Tokens.sp6),
    contentPadding = PaddingValues(horizontal = Tokens.listPad),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
) {
    items(screens, key = { (s) -> s.id }) { (s, shot) ->
        val task = build.tasks.firstOrNull { it.n in s.tasks }
        val states = if (shot.isDrawing) s.drawing?.states.orEmpty().size else 1
        val open = task?.let { t -> { page.open(Body.Task, "${t.n}") } }
        ShotFigure(page, shot, ShotSize.Look, builtName(s), states, onClick = open)
    }
}

@Composable
private fun WorkLine(row: WorkRow, onOpen: () -> Unit) = Row(
    Modifier.fillMaxWidth().heightIn(min = Tokens.rowOne).clickable(onClick = onOpen)
        .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
    verticalAlignment = Alignment.CenterVertically
) {
    Text(row.name, Modifier.weight(1f), style = Type.body.copy(fontWeight = FontWeight.Medium), color = av.fg)
    if (row.word != null) {
        Text(row.word, Modifier.padding(start = Tokens.sp4), style = Type.footnote, color = av.fgMuted)
    }
    // The word beside it says the same.
    WorkMark(row.mark, if (row.word == null) Modifier else Modifier.clearAndSetSemantics {})
}

@Composable
private fun WorkMark(mark: Mark, modifier: Modifier = Modifier) = when (mark) {
    Mark.Waiting -> StateRing(RingState.Task, modifier)
    Mark.Working -> StageMark(Stage.Half, modifier)
    Mark.NeedsYou -> AvIcon("question", null, Tokens.icon, modifier.size(Tokens.icon), tint = av.needsYou)
    Mark.Done -> StateRing(RingState.Done, modifier)
}

// What you write goes to the chat. A running build has no main button, only Pause.
@Composable
internal fun FeatureBar(page: BuildPage, build: EngineBuild, part: BuildPart) {
    val asks = asksOf(build, part, rememberAsks(page, build))
    val hold = holdOf(build, part, asks.isNotEmpty())
    // Until the next read of the build.
    var sending by remember(build) { mutableStateOf(false) }
    val talk = if (onlyFeature(build) != null) page::talk else ({ page.talkAbout("\u201c${part.name}\u201d: ") })
    TalkBar(page, CHANGE, talk) {
        if (hold != null) {
            Button(hold.label, {
                sending = true
                page.tellBuild(hold.act) { taken -> if (!taken) sending = false }
            }, enabled = !sending && !page.hub.readOnly)
        }
    }
}
