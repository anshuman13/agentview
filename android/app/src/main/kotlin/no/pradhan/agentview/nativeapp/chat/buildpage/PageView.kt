package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.PlanBar
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.PlanBody
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.PlanPictureBar
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.PlanPictureBody
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.PlanTaskBar
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.PlanTaskBody
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.partOfScreen
import no.pradhan.agentview.nativeapp.chat.buildpage.plan.planTask
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.Loading

// The page of a chat with a plan or a build: its header, one body and the bar at the foot. asks: what the chat or an
// agent of the build waits for, over the bar.
@Composable
internal fun PageView(page: BuildPage, chat: PageChat, onBack: (() -> Unit)?, asks: @Composable () -> Unit) {
    val shown = page.shown
    val parts = shown?.let { pageParts(page, it) }
    BackHandler(page.canGoBack) { page.back() }
    Column(Modifier.fillMaxSize()) {
        PageTop(page, chat, onBack)
        val body = Modifier.weight(1f).fillMaxWidth()
        when {
            parts != null -> parts.body(body)
            !page.ready -> Box(body) { Loading("Loading the build") }
            page.error.isNotEmpty() -> FailedState("Could not load the build", page.reload, body, details = page.error)
            else -> Box(body) { EmptyState("The build is gone", small = false) }
        }
        asks()
        if (parts == null) TalkBar(page) else parts.bar()
    }
}

private class PageParts(val body: @Composable (Modifier) -> Unit, val bar: @Composable () -> Unit)

private fun pageParts(page: BuildPage, shown: Opened): PageParts? {
    val plan = page.plan
    val build = page.build
    return when {
        page.onPlan -> plan?.let { planParts(page, it, shown) }
        else -> build?.let { buildParts(page, it, shown) }
    }
}

private fun planParts(page: BuildPage, plan: BuildPlan, shown: Opened): PageParts {
    val task = if (shown.body == Body.Task) planTask(plan, shown.id) else null
    val part = if (shown.body == Body.Picture) partOfScreen(plan, shown.id) else null
    return when {
        task != null -> PageParts({ PlanTaskBody(page, plan, task, it) }) { PlanTaskBar(page, plan, task) }
        part != null -> PageParts({ PlanPictureBody(page, plan, shown.id, it) }) { PlanPictureBar(page, plan, part) }
        else -> PageParts({ PlanBody(page, plan, it) }) { PlanBar(page, plan) }
    }
}

private fun buildParts(page: BuildPage, build: EngineBuild, shown: Opened): PageParts? = when (shown.body) {
    Body.Part -> build.parts.firstOrNull { it.id == shown.id }?.let { part ->
        PageParts({ FeatureBody(page, build, part, it) }) { FeatureBar(page, build, part) }
    }
    Body.Task -> shown.id.toIntOrNull()?.let { n -> workParts(page, build, n) }
    Body.Agent -> shown.id.toIntOrNull()?.let { n ->
        PageParts({ AgentChat(page, build, n, it) }) { AgentBar(page, build, n) }
    }
    else -> firstParts(page, build)
}

// A fix has the page of the task it mends, and the check and review of a feature have one page.
private fun workParts(page: BuildPage, build: EngineBuild, at: Int): PageParts {
    val n = homeOf(build, at)
    val part = reviewedAt(build, n)
    return PageParts({ if (part != null) ReviewBody(page, build, part, it) else TaskBody(page, build, n, it) }) {
        TaskBar(page, build, n)
    }
}

// A build with one feature opens on it.
private fun firstParts(page: BuildPage, build: EngineBuild): PageParts {
    val part = onlyFeature(build) ?: return PageParts({ RunningBody(page, build, it) }) { RunningBar(page, build) }
    return PageParts({ FeatureBody(page, build, part, it) }) { FeatureBar(page, build, part) }
}

// The chat's conversation in place of the page, under the page's name. Back closes it.
@Composable
internal fun TalkView(
    page: BuildPage,
    chat: PageChat,
    onClose: () -> Unit,
    conversation: @Composable ColumnScope.() -> Unit
) {
    BackHandler { onClose() }
    Column(Modifier.fillMaxSize()) {
        TalkTop(page, chat, onClose)
        conversation()
    }
}
