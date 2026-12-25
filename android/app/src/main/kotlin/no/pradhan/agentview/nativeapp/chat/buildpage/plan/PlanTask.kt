package no.pradhan.agentview.nativeapp.chat.buildpage.plan

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.chat.buildpage.Body
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.PageText
import no.pradhan.agentview.nativeapp.chat.buildpage.ShotSize
import no.pradhan.agentview.nativeapp.chat.buildpage.TalkBar
import no.pradhan.agentview.nativeapp.chat.buildpage.task.Subtasks
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.PlanTask
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The page of a task that is planned: its text, its own drawings, how it is checked and what comes before it.
@Composable
internal fun PlanTaskBody(page: BuildPage, plan: BuildPlan, task: PlanTask, modifier: Modifier = Modifier) {
    val drawn = remember(page.chat, plan) { drawnScreens(page.chat, plan) }
    val own = drawn.filter { it.screen.id in task.screens }
    val before = remember(plan, task) { planTasks(plan).filter { it.id in task.after } }
    val inset = Modifier.padding(horizontal = Tokens.listPad)
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = Tokens.sp12)) {
        item(key = "text") {
            PageText(task.name, Type.title, av.fgStrong)
            Markdown(task.what, inset.padding(vertical = Tokens.sp2))
        }
        if (own.isNotEmpty()) item(key = "drawings") { Drawings(page, own) }
        item(key = "subtasks") { Subtasks(page, task.n, task.subtasks) }
        if (task.done.isNotBlank()) {
            item(key = "done") {
                SectionHeader("Done when")
                Markdown("- ${task.done}", inset)
            }
        }
        if (before.isNotEmpty()) item(key = "after") { SectionHeader("Starts after") }
        taskRows(page, before) { t -> drawn.firstOrNull { it.screen.id in t.screens } }
    }
}

// Named by the app they are of, or by the screen when an app has several.
@Composable
private fun Drawings(page: BuildPage, drawn: List<Drawn>) = LazyRow(
    Modifier.padding(top = Tokens.sp4),
    contentPadding = PaddingValues(horizontal = Tokens.listPad),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
) {
    val named = drawn.distinctBy { it.screen.app }.size < drawn.size
    items(drawn, key = { it.screen.id }) { d ->
        val app = if (d.shot.phone) "Phone" else "Mac"
        val caption = if (named) d.shot.name(d.screen) else if (d.shot.isDrawing) app else "$app today"
        ShotFigure(page, d.shot, ShotSize.Large, caption, d.states(), muted = true) {
            page.open(Body.Picture, d.screen.id)
        }
    }
}

@Composable
internal fun PlanTaskBar(page: BuildPage, plan: BuildPlan, task: PlanTask) =
    if (plan.started) TalkBar(page) else TalkBar(page, "", { page.talkAbout("Task \u201c${task.name}\u201d: ") })
