package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.PlanActs
import no.pradhan.agentview.nativeapp.net.PlanChoice
import no.pradhan.agentview.nativeapp.net.PlanPart
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural

// Screen 1: the parts, one picture per slide, and your choices under them.
@Composable
internal fun PlanBody(page: BuildPage, plan: BuildPlan, modifier: Modifier = Modifier) {
    var choosing by remember { mutableStateOf<String?>(null) }
    Column(modifier.verticalScroll(rememberScrollState())) {
        if (plan.parts.isEmpty()) PageText(plan.goal) else Slides(page, plan)
        if (plan.choices.isNotEmpty()) SectionHeader("Choices I made")
        plan.choices.forEach { c ->
            PairRow(c.question, c.asked?.let { "$it, asked for" } ?: c.pick) { choosing = c.id }
        }
        if (plan.note != null) {
            SectionHeader("Good to know")
            PageText(plan.note)
            Spacer(Modifier.padding(top = Tokens.sp4))
        }
        if (plan.untouched.isNotEmpty()) PairRow("Not touched", plan.untouched.joinToString(", "))
        plan.check?.let { PairRow("Checked with", it, style = Mono) }
        Spacer(Modifier.padding(bottom = Tokens.sp8))
    }
    plan.choices.firstOrNull { it.id == choosing }?.let { ChoiceSheet(page, plan, it) { choosing = null } }
}

@Composable
private fun Slides(page: BuildPage, plan: BuildPlan) {
    val parts by rememberUpdatedState(plan.parts)
    val start = plan.parts.indexOfFirst { it.id == page.notes.slide }.coerceAtLeast(0)
    val pager = rememberPagerState(start) { parts.size }
    LaunchedEffect(pager) {
        snapshotFlow { pager.settledPage }.collect { at -> parts.getOrNull(at)?.let { page.notes.slide = it.id } }
    }
    Column {
        HorizontalPager(
            pager,
            Modifier.fillMaxWidth().padding(top = Tokens.sp2),
            verticalAlignment = Alignment.Top,
            key = { parts.getOrNull(it)?.id ?: it }
        ) { at -> parts.getOrNull(at)?.let { Slide(page, plan, it) } }
        if (parts.size > 1) {
            val said = "Part ${pager.currentPage + 1} of ${parts.size}"
            Dots(
                pager.currentPage,
                parts.size,
                Modifier.fillMaxWidth().padding(top = Tokens.sp6).clearAndSetSemantics { contentDescription = said }
            )
        }
    }
}

// The margin is in the slide, so nothing of the next one shows beside it.
@Composable
private fun Slide(page: BuildPage, plan: BuildPlan, part: PlanPart) = Column(
    Modifier.fillMaxWidth().clickable(onClickLabel = "Open the part") { page.open(Body.Part, part.id) }
        .padding(horizontal = Tokens.listPad)
) {
    val shots = part.screens.mapNotNull { planShot(page.chat, plan, it) }
    val shot = shots.firstOrNull { it.isDrawing } ?: shots.firstOrNull()
    SlidePicture(page, shot)
    if (shot?.isDrawing == false) Text(TODAY, style = Type.footnote, color = av.fgMuted)
    Text(part.name, Modifier.padding(top = Tokens.sp4), style = Type.headline)
    val notice = part.notice.trim().trimEnd('.')
    val tasks = plural(part.tasks.size, "task")
    Text(if (notice.isEmpty()) tasks else "$notice. $tasks", style = Type.footnote, color = av.fgMuted)
}

internal const val TODAY = "The screen as it is today"

// The part of the window a slide's picture may fill, so the name and the dots under it are in view.
private const val PICTURE_SHARE = 0.5f

// The top of a tall drawing. The opened part has all of it.
@Composable
private fun SlidePicture(page: BuildPage, shot: Shot?) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    val most = LocalConfiguration.current.screenHeightDp.dp * PICTURE_SHARE
    Box(Modifier.fillMaxWidth().heightIn(max = most).clip(shape).border(Tokens.hairline, av.borderCard, shape)) {
        if (shot == null) {
            // As tall as a drawing of the desktop, so the page does not jump at the end of a swipe.
            Box(Modifier.fillMaxWidth().aspectRatio(DESKTOP_SHAPE), contentAlignment = Alignment.Center) {
                EmptyState("No screen changes in this part")
            }
        } else {
            PageShot(page, shot, Modifier.wrapContentHeight(Alignment.Top, unbounded = true), edge = false)
        }
    }
}

// The options of a choice. Another pick asks the chat to change the plan and its drawings.
@Composable
private fun ChoiceSheet(page: BuildPage, plan: BuildPlan, choice: PlanChoice, onDismiss: () -> Unit) = Sheet(
    onDismiss,
    choice.question,
    padded = false,
    full = false
) {
    ChoiceFacts(plan, choice)
    val canPick = !page.hub.readOnly && !plan.started
    Group {
        choice.options.forEachIndexed { i, option ->
            if (i > 0) Hairline()
            val pick = {
                page.choose(choice, option)
                onDismiss()
            }
            OptionRow(choice, option, pick.takeIf { canPick })
        }
    }
}

@Composable
private fun OptionRow(choice: PlanChoice, option: String, onPick: (() -> Unit)?) {
    val meta = if (option == choice.pick) "In the plan now" else null
    ChoiceRow(option, meta, option == (choice.asked ?: choice.pick), onClick = onPick)
}

// The asked one again asks once more, for an agent that did not follow it.
private fun BuildPage.choose(choice: PlanChoice, option: String) {
    if (option != choice.pick || choice.asked != null) tellPlan(PlanActs.choose(choice.id, option))
}

@Composable
private fun ChoiceFacts(plan: BuildPlan, choice: PlanChoice) = Column {
    val shown = plan.parts.flatMap { it.screens }.filter { it.id in choice.shows }.joinToString(", ") { it.name }
    if (choice.why.isNotEmpty()) PageText(choice.why, color = av.fgMuted)
    if (shown.isNotEmpty()) PageText("Shown in the drawing of $shown", Type.footnote, av.fgMuted)
    if (choice.asked != null) PageText("The plan does not have your pick yet", Type.footnote, av.fgMuted)
    Spacer(Modifier.padding(top = Tokens.sp4))
}

@Composable
internal fun PlanBar(page: BuildPage, plan: BuildPlan) {
    if (plan.started) return TalkBar(page)
    val unsent = plan.parts.sumOf { page.notes.unsent(it) }
    val why = plan.waits ?: if (unsent > 0) "${plural(unsent, "note")} on the drawings not sent yet" else null
    Column {
        if (why != null) PageText(why, Type.footnote, av.fgMuted)
        TalkBar(page, "Change something") { BuildAll(page, plan) }
    }
}

@Composable
private fun BuildAll(page: BuildPage, plan: BuildPlan) {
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
