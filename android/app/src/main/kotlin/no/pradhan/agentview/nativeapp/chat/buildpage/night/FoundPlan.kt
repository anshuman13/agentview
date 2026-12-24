package no.pradhan.agentview.nativeapp.chat.buildpage.night

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.buildPlan
import no.pradhan.agentview.nativeapp.app.hub.planAct
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.PageBar
import no.pradhan.agentview.nativeapp.chat.buildpage.PageText
import no.pradhan.agentview.nativeapp.chat.buildpage.TalkBar
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.CHANGE
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.sentence
import no.pradhan.agentview.nativeapp.net.BuildActs
import no.pradhan.agentview.nativeapp.net.BuildPart
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.net.PlanActs
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.rememberLoad

// What goes to the chat, whose agent then has the plan as its own.
private const val GO_ON =
    "I want this. Ask me what is not decided yet, one question at a time, then write the plan again."

// The page of a feature the build only wrote a plan for: why, what it would do, and what is left for you to decide.
@Composable
internal fun FoundPlanBody(page: BuildPage, part: BuildPart, slug: String, modifier: Modifier = Modifier) {
    val (plan, again) = rememberLoad(page.chat, slug) { page.hub.buildPlan(page.chat, slug) }
    val does = plan.data?.parts.orEmpty().map { sentence(it.notice) }.filter { it.isNotEmpty() }
    val open = plan.data?.before.orEmpty().filter { it.kind == "question" }.map { it.needs.text }
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = Tokens.sp12)) {
        item(key = "text") { PageText(part.text) }
        item(key = "why") { Why(part) }
        item(key = "does") { Points("What it would do", does) }
        item(key = "open") { Points("Not decided", open) }
        if (plan.error.isNotEmpty()) {
            item(key = "error") { FailedState("Could not load the plan", again, details = plan.error, small = true) }
        }
    }
}

// Why the build added a feature by itself.
@Composable
internal fun Why(part: BuildPart) {
    val why = part.found?.why?.ifEmpty { null } ?: return
    Column(Modifier.padding(bottom = Tokens.sp6)) {
        SectionHeader("Why it was added")
        PageText(sentence(why))
    }
}

@Composable
private fun Points(title: String, lines: List<String>) {
    if (lines.isEmpty()) return
    Column {
        SectionHeader(title)
        Markdown(lines.joinToString("\n") { "- $it" }, Modifier.padding(horizontal = Tokens.listPad))
    }
}

// Nothing to decide while the night still runs, once you left it out, or while the chat makes the plan ready.
@Composable
internal fun FoundPlanBar(page: BuildPage, build: EngineBuild, part: BuildPart, slug: String) = Column {
    val over = !isNight(build, System.currentTimeMillis())
    if (over && part.notBuilt == null && page.plan?.slug != slug) Decide(page, build, part, slug)
    TalkBar(page, CHANGE, { page.talkAbout("\u201c${part.name}\u201d: ") })
}

@Composable
private fun Decide(page: BuildPage, build: EngineBuild, part: BuildPart, slug: String) = PageBar(page) {
    var sending by remember(build) { mutableStateOf(false) }
    val enabled = !sending && !page.hub.readOnly
    val leave = {
        sending = true
        page.tellBuild(BuildActs.leaveOut(part.id)) { taken -> if (!taken) sending = false }
    }
    val goOn = {
        sending = true
        page.hub.planAct(page.chat, slug, PlanActs.change(GO_ON)) { taken ->
            sending = false
            if (taken) page.talk()
        }
    }
    if (build.state != "stopped") Button("Not now", leave, Modifier.weight(1f), enabled = enabled, fill = true)
    Button("Go on with it", { goOn() }, Modifier.weight(1f), ButtonVariant.Filled, enabled = enabled, fill = true)
}
