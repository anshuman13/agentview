package no.pradhan.agentview.nativeapp.chat.buildpage.plan

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.chat.buildpage.Body
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.PageText
import no.pradhan.agentview.nativeapp.chat.buildpage.ShotSize
import no.pradhan.agentview.nativeapp.chat.buildpage.TalkBar
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.PlanActs
import no.pradhan.agentview.nativeapp.net.PlanTask
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.PillTabs
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.StateRing
import no.pradhan.agentview.nativeapp.ui.TabItem
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The page of a feature that is planned: what it does, how it looks and behaves, and its tasks.
@Composable
internal fun PlanBody(page: BuildPage, plan: BuildPlan, modifier: Modifier = Modifier) {
    val drawn = remember(page.chat, plan) { drawnScreens(page.chat, plan) }
    val tasks = remember(plan) { planTasks(plan) }
    val lines = remember(plan) { behaviours(plan) }
    val both = drawn.distinctBy { it.screen.app }.size > 1
    var app by rememberSaveable(plan.slug) { mutableStateOf(PHONE_APP) }
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = Tokens.sp12)) {
        item(key = "goal") { PageText(plan.goal) }
        if (drawn.isNotEmpty()) {
            item(key = "looks") {
                SectionHeader("How it looks", action = if (both) ({ AppTabs(app) { app = it } }) else null)
                Looks(page, tasks, if (both) drawn.filter { it.screen.app == app } else drawn)
            }
        }
        if (lines.isNotEmpty()) item(key = "behaves") { SectionHeader("How it behaves") }
        items(lines) { line ->
            BehaviourLine(line, changeOf(page, plan, line))
        }
        item(key = "tasks") { SectionHeader("Tasks") }
        taskRows(page, tasks) { t ->
            val own = drawn.filter { it.screen.id in t.screens }
            own.firstOrNull { it.screen.app == app } ?: own.firstOrNull()
        }
    }
}

@Composable
internal fun AppTabs(app: String, onApp: (String) -> Unit) = PillTabs(
    listOf(TabItem("desktop", "Mac"), TabItem(PHONE_APP, "Phone")),
    app,
    onApp,
    Modifier.width(IntrinsicSize.Max)
)

// The screens beside each other. One opens the first task that changes it.
@Composable
private fun Looks(page: BuildPage, tasks: List<PlanTask>, drawn: List<Drawn>) = LazyRow(
    contentPadding = PaddingValues(horizontal = Tokens.listPad),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
) {
    items(drawn, key = { it.screen.id }) { d ->
        val task = tasks.firstOrNull { d.screen.id in it.screens }
        ShotFigure(page, d.shot, ShotSize.Look, d.shot.name(d.screen), d.states().size) {
            if (task == null) page.open(Body.Picture, d.screen.id) else page.open(Body.Task, task.n.toString())
        }
    }
}

// A decision can be changed in the chat until the build starts.
private fun changeOf(page: BuildPage, plan: BuildPlan, line: Behaviour): (() -> Unit)? {
    val what = line.decision?.what
    if (what == null || plan.started || page.hub.readOnly) return null
    return { page.talkAbout("Change \u201c$what\u201d: ") }
}

@Composable
internal fun BehaviourLine(line: Behaviour, onClick: (() -> Unit)? = null) = Column(
    Modifier.fillMaxWidth()
        .then(if (onClick != null) Modifier.clickable(onClickLabel = "Change it", onClick = onClick) else Modifier)
        .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
) {
    if (line.label != null) Text(line.label, style = Type.footnote, color = av.fgMuted)
    Text(line.text, style = Type.body, color = av.fg)
}

// Each task opens its own page.
internal fun LazyListScope.taskRows(page: BuildPage, tasks: List<PlanTask>, drawn: (PlanTask) -> Drawn?) =
    items(tasks, key = { "task-${it.n}" }) { t ->
        val picture: (@Composable () -> Unit)? = drawn(t)?.let { d -> @Composable { ShotMini(page, d.shot) } }
        Column {
            Hairline()
            ListRow(
                t.name,
                leading = { StateRing(RingState.Task) },
                leadMin = Tokens.icon,
                trailing = picture?.let { p -> { p() } },
                onClick = { page.open(Body.Task, t.n.toString()) }
            )
        }
    }

@Composable
internal fun PlanBar(page: BuildPage, plan: BuildPlan) {
    if (plan.started) return TalkBar(page)
    Column {
        AboveBuild(page, plan)
        TalkBar(page, CHANGE) { BuildAll(page, plan) }
    }
}

internal const val CHANGE = "Change something"

// What you have to know before you press Build all.
@Composable
internal fun AboveBuild(page: BuildPage, plan: BuildPlan) {
    val unsent = plan.parts.any { page.notes.unsent(it) > 0 }
    val why = plan.waits ?: if (unsent) "Your notes on the drawings are not sent yet" else null
    if (plan.newCheck && plan.check != null) {
        val shape = RoundedCornerShape(Tokens.radiusLg)
        PageText("New check command", Type.footnote, av.fgMuted)
        Text(
            plan.check,
            Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad)
                .border(Tokens.hairline, av.border, shape).padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
            style = Mono,
            color = av.fg
        )
    }
    if (why != null) PageText(why, Type.footnote, av.fgMuted)
}

@Composable
internal fun BuildAll(page: BuildPage, plan: BuildPlan) {
    var sending by remember { mutableStateOf(false) }
    Button(
        "Build all",
        {
            sending = true
            page.tellPlan(PlanActs.approve(plan)) { ok ->
                sending = false
                // Goes on to the build, also when you had picked the plan.
                if (ok) page.pick("")
            }
        },
        variant = ButtonVariant.Filled,
        enabled = plan.waits == null && !sending && !page.hub.readOnly
    )
}
