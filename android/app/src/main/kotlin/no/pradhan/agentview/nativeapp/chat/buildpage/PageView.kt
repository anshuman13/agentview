package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.chat.sheetHeight
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FailedState
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.PageSheet
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.keepScrollInside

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
    val part = plan.parts.firstOrNull { shown.body == Body.Part && it.id == shown.id }
        ?: return PageParts({ PlanBody(page, plan, it) }) { PlanBar(page, plan) }
    return PageParts({ PlanPartBody(page, plan, part, it) }) { PlanPartBar(page, plan, part) }
}

private fun buildParts(page: BuildPage, build: EngineBuild, shown: Opened): PageParts? = when (shown.body) {
    Body.Part -> build.parts.firstOrNull { it.id == shown.id }?.let { part ->
        PageParts({ BuildPartBody(page, build, part, it) }) { BuildPartBar(page, build, part) }
    }
    Body.Task -> shown.id.toIntOrNull()?.let { n ->
        PageParts({ TaskBody(page, build, n, it) }) { TaskBar(page, build, n) }
    }
    Body.Question -> questions(build).firstOrNull { it.id == shown.id }?.let { asked ->
        PageParts({ QuestionBody(page, build, asked, it) }) { QuestionBar(page, build, asked) }
    }
    Body.Accept -> shownScreen(build, page.place)?.let { screen ->
        PageParts({ AcceptBody(page, build, screen, it) }) { AcceptBar(page, build, screen) }
    }
    Body.Result -> build.result?.let { end ->
        PageParts({ ResultBody(page, build, end, it) }) { ResultBar(page, build) }
    }
    else -> PageParts({ RunningBody(page, build, it) }) { RunningBar(page, build) }
}

// The chat's conversation over the page. A swipe down on its bar, a tap beside it or Back closes it.
@Composable
internal fun TalkSheet(onClose: () -> Unit, conversation: @Composable ColumnScope.() -> Unit) =
    PageSheet(onClose, handle = true, color = av.bg) {
        Column(Modifier.fillMaxWidth().height(sheetHeight()).keepScrollInside(), content = conversation)
    }
