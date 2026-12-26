package no.pradhan.agentview.nativeapp.chat.buildpage.night

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.Panel
import io.github.anshuman13.tilework.Rest
import io.github.anshuman13.tilework.TabItem
import io.github.anshuman13.tilework.Tabs
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.TimeDialog
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.answerPlan
import no.pradhan.agentview.nativeapp.chat.buildpage.Answering
import no.pradhan.agentview.nativeapp.chat.buildpage.AskPanel
import no.pradhan.agentview.nativeapp.chat.buildpage.Body
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.CardFoot
import no.pradhan.agentview.nativeapp.chat.buildpage.Choice
import no.pradhan.agentview.nativeapp.chat.buildpage.Question
import no.pradhan.agentview.nativeapp.chat.buildpage.UnderGiven
import no.pradhan.agentview.nativeapp.chat.buildpage.WriteField
import no.pradhan.agentview.nativeapp.chat.composer.answeredLine
import no.pradhan.agentview.nativeapp.net.BuildPlan
import no.pradhan.agentview.nativeapp.net.NightQuestion
import no.pradhan.agentview.nativeapp.net.PlanActs
import no.pradhan.agentview.nativeapp.ui.Markdown

private const val MORNING = 7
private const val HOUR = 60

private val ALWAYS = listOf(
    "It starts looking when your own features are built or wait for you.",
    "It tries the built app, and reads what the reviews found and the open tasks on the Board.",
    "It adds one thing at a time, as its own feature, and says why.",
    "A bug or a small change is built and reviewed like your own features.",
    "A new feature or a new layout is drawn and planned first, then built too.",
    "It goes on until the stop time."
).joinToString("\n") { "- $it" }

// After Build overnight: what could stop the night, one question at a time, then when it stops.
@Composable
internal fun NightPanel(page: BuildPage, plan: BuildPlan) {
    if (!page.place.night || plan.started) return
    val (given, open) = plan.before.partition { page.hub.answers.of(nightKey(plan, it)) != null }
    val question = open.firstOrNull()
    // What you wrote is there again after an Undo.
    val kept = rememberSaveableStateHolder()
    UnderGiven(page, given.map { nightKey(plan, it) }) {
        kept.SaveableStateProvider(question?.id.orEmpty()) {
            if (question == null) SetNight(page, plan) else Rest(Unit) { Before(page, plan, question, open.size - 1) }
        }
    }
}

private fun nightKey(plan: BuildPlan, q: NightQuestion) = "${plan.slug} ${q.id}"

@Composable
private fun Before(page: BuildPage, plan: BuildPlan, q: NightQuestion, more: Int) {
    val settle = { answer: String ->
        val line = answeredLine(listOf(answer))
        page.hub.answerPlan(nightKey(plan, q), page.chat, plan.slug, line, PlanActs.settle(q.id, answer))
    }
    // The command itself says what Allow does.
    val said = if (q.kind == "command") q.needs.answers.reversed() else emptyList()
    val two = said.map { a -> Choice(a.text) { settle(a.text) } }
    AskPanel(
        page,
        plan,
        Question(q.task, askedBy(plan, q), q.needs),
        Answering(two, own = q.kind == "question") { text, _ -> settle(text) },
        after = if (more > 0) "$more more before the night" else null,
        onFrom = q.task?.let { n -> { page.open(Body.Task, "$n") } }
    )
}

// When the night ends. prompt: what to look for once all is built, null to stop then.
private data class NightSet(val time: Int, val looks: Boolean, val words: String) {
    val prompt get() = words.trim().takeIf { looks }
}

@Composable
private fun SetNight(page: BuildPage, plan: BuildPlan) {
    var time by rememberSaveable { mutableStateOf(MORNING * HOUR) }
    var looks by rememberSaveable { mutableStateOf(false) }
    var words by rememberSaveable(plan.slug) { mutableStateOf(plan.more) }
    Panel(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6)) {
        Text(
            "Build overnight",
            Modifier.semantics { heading() },
            style = Type.body.copy(fontWeight = FontWeight.Medium),
            color = palette.fg
        )
        Column {
            Setting("Stop at") { TimeChip(time) { time = it } }
            Quiet("Nothing new starts after this. What it is building then is finished first.")
            if (plan.battery) Quiet("Your Mac runs on its battery now. If that runs out, the build stops.")
        }
        Setting("When all is built") {
            val items = listOf(TabItem("stop", "Stop"), TabItem("more", "Find more work"))
            val on = if (looks) "more" else "stop"
            Tabs(items, on, { looks = it == "more" }, Modifier.width(IntrinsicSize.Max), pills = true)
        }
        if (looks) {
            Text("What should it look for?", style = Type.body, color = palette.fg)
            WriteField(words, { words = it }, "Write what to try and look for")
            Always()
        }
        StartNight(page, plan, NightSet(time, looks, words))
    }
}

@Composable
private fun StartNight(page: BuildPage, plan: BuildPlan, night: NightSet) = CardFoot {
    var sending by remember(plan) { mutableStateOf(false) }
    val start = {
        sending = true
        page.tellPlan(PlanActs.approve(plan, hhmm(night.time), night.prompt)) { taken ->
            // Goes on to the build, also when you had picked the plan.
            if (taken) page.pick("") else sending = false
        }
    }
    val free = page.notes.waits(plan) == null && !page.hub.readOnly
    Button("Cancel", { page.night(false) }, enabled = !sending)
    Button(
        "Start",
        start,
        variant = ButtonVariant.Filled,
        enabled = free && !sending && night.prompt?.isEmpty() != true
    )
}

private fun hhmm(minutes: Int) = "%02d:%02d".format(minutes / HOUR, minutes % HOUR)

// The control goes under the words when both do not fit in one row.
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Setting(label: String, control: @Composable () -> Unit) = FlowRow(
    Modifier.fillMaxWidth(),
    horizontalArrangement = Arrangement.SpaceBetween,
    itemVerticalAlignment = Alignment.CenterVertically
) {
    Text(label, style = Type.body, color = palette.fg)
    control()
}

@Composable
private fun Quiet(text: String) =
    Text(text, Modifier.padding(top = Tokens.sp4), style = Type.footnote, color = palette.fgMuted)

@Composable
private fun TimeChip(minutes: Int, onPick: (Int) -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    val shape = RoundedCornerShape(Tokens.radiusLg)
    Box(
        Modifier.heightIn(min = Tokens.touch).clip(shape).border(Tokens.hairline, palette.border, shape)
            .clickable(onClickLabel = "Change the time") { open = true }.padding(horizontal = Tokens.sp6),
        contentAlignment = Alignment.Center
    ) { Text(hhmm(minutes), style = Type.body.copy(fontWeight = FontWeight.Medium), color = palette.fg) }
    if (!open) return
    val close = { open = false }
    TimeDialog("Stop at", minutes / HOUR, minutes % HOUR, "Set", "Cancel", { h, m ->
        onPick(h * HOUR + m)
        close()
    }, close, close)
}

@Composable
private fun Always() = Column {
    var open by rememberSaveable { mutableStateOf(false) }
    Row(
        Modifier.heightIn(min = Tokens.touch).clickable { open = !open },
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp2),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text("What it always does", style = Type.body, color = palette.fgMuted)
        TileworkIcon(if (open) "chevron-down" else "chevron-right", null, Tokens.iconSm, tint = palette.fgMuted)
    }
    if (open) Markdown(ALWAYS)
}
