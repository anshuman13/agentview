package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.ui.Modifier
import kotlinx.serialization.json.JsonObject
import no.pradhan.agentview.nativeapp.chat.buildpage.night.Cards
import no.pradhan.agentview.nativeapp.chat.buildpage.night.NightLine
import no.pradhan.agentview.nativeapp.chat.buildpage.night.Waiting
import no.pradhan.agentview.nativeapp.chat.buildpage.night.Why
import no.pradhan.agentview.nativeapp.chat.buildpage.night.isNight
import no.pradhan.agentview.nativeapp.chat.buildpage.night.missingFeature
import no.pradhan.agentview.nativeapp.chat.buildpage.night.nightRows
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.AppTabs
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.BehaviourLine
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.CHANGE
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.PHONE_APP
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.ShotFigure
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.behaviours
import no.pradhan.agentview.nativeapp.chat.design.isDarkApp
import no.pradhan.agentview.nativeapp.net.BuildActs
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.BuildScreen
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Tokens

// The page of a feature that is built: the page of its plan, with what it asks you first and how far each task is.
@Composable
internal fun FeatureBody(page: BuildPage, build: EngineBuild, part: BuildPart, modifier: Modifier = Modifier) {
    val dark = isDarkApp(page.hub)
    val asks = asksOf(build, part, rememberAsks(page, build))
    val now = System.currentTimeMillis()
    val missing = if (asks.isEmpty()) missingFeature(build, part, now) else null
    val alone = onlyFeature(build) != null
    val rows = remember(build, part, asks) { workRows(build, part, asks.mapNotNull { it.n }.toSet()) }
    val screens = remember(build, part, dark) {
        builtScreens(page.chat, build, build.screens.filter { it.id in part.screens }, dark)
    }
    // The plan tells more of a build with one feature.
    val plan = page.plan?.takeIf { it.slug == build.plan && alone }
    val lines = remember(plan) { plan?.let(::behaviours).orEmpty() }
    val text = plan?.goal ?: part.text
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = Tokens.sp12)) {
        if (text.isNotEmpty()) item(key = "text") { PageText(text) }
        if (alone) item(key = "line") { NightLine(build, now) }
        item(key = "why") { Why(part) }
        item(key = "cards") { Cards(page, build, Waiting(asks, listOfNotNull(missing), problemsOf(build, part))) }
        if (screens.isNotEmpty()) item(key = "looks") { Looks(page, build, screens) }
        items(rows, key = { "row-${it.n}" }) { TaskLine(page, it) }
        if (alone) nightRows(page, build, asks.mapNotNull { it.n }.toSet())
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

// What you write goes to the chat. A running build has no main button, only Pause, and a finished one Open it. What the
// build found by itself has Remove once the night is over.
@Composable
internal fun FeatureBar(page: BuildPage, build: EngineBuild, part: BuildPart) {
    val asks = asksOf(build, part, rememberAsks(page, build))
    val hold = holdOf(build, part, asks.isNotEmpty())
    val tried = remember(build, part) { triedOf(build, part) }
    // Until the next read of the build.
    var sending by remember(build) { mutableStateOf(false) }
    val talk = if (onlyFeature(build) != null) page::talk else ({ page.talkAbout("\u201c${part.name}\u201d: ") })
    val tell = { act: JsonObject ->
        sending = true
        page.tellBuild(act) { taken -> if (!taken) sending = false }
    }
    val enabled = !sending && !page.hub.readOnly
    TalkBar(page, CHANGE, talk) {
        if (hold != null) Button(hold.label, { tell(hold.act) }, enabled = enabled)
        when {
            part.found == null -> tried?.let { OpenIt(it) }
            part.state == "done" && !isNight(build, System.currentTimeMillis()) ->
                Button("Remove", { tell(BuildActs.remove(part.id)) }, enabled = enabled)
        }
    }
}
