package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.OneLine
import io.github.anshuman13.tilework.ROW_TITLE_LINES
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.rememberNow
import no.pradhan.agentview.nativeapp.app.SpecLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.runControl
import no.pradhan.agentview.nativeapp.app.hub.showTranscript
import no.pradhan.agentview.nativeapp.chat.composer.PendingList
import no.pradhan.agentview.nativeapp.chat.running.RunningAgent
import no.pradhan.agentview.nativeapp.chat.workedMinutes
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Pending

private class Tap(val label: String, val go: () -> Unit)

// What the rows need of the chat around them.
internal class BuildFacts(
    val live: LiveChat,
    val run: ChatRun,
    val agents: List<RunningAgent>,
    val pending: List<Pending>,
    val mode: String,
    val onOpenAgent: (String) -> Unit
) {
    val running get() = run.state == "running"
}

// A task's row. A tap on a helper's task opens its agent page, on the main agent's the transcript, on a merged one its
// result and commits. An open question takes the row's place.
@Composable
internal fun TaskRow(hub: Hub, facts: BuildFacts, t: FlowTask, result: TaskResult?) {
    if (t.needs && facts.pending.isNotEmpty()) return AskingTask(hub, facts, t)
    val helper = facts.agents.firstOrNull { it.id == t.agentId }
    var open by rememberSaveable(facts.live.id, t.text) { mutableStateOf(false) }
    val done = doneText(t, result)
    val tap = if (done == null) workTap(hub, facts, t, helper) else Tap(doneTap(open)) { open = !open }
    Column {
        TaskLine(t, workTime(facts, t, helper), tap, open) {
            if (t.state == "working") {
                WorkLine(facts, t, helper)
            } else {
                Meta(stateLine(t, result, done, open, facts.running))
            }
            Meta(t.loop)
        }
        if (t.needs) Blocked(hub, facts)
        if (showsSteps(t, facts.running)) StepBar(t)
    }
}

@Composable
private fun AskingTask(hub: Hub, facts: BuildFacts, t: FlowTask) = Column {
    Text(
        "Task ${t.n} \u00b7 ${plainTitle(t.text)}",
        Modifier.padding(horizontal = Tokens.listPad),
        style = Type.footnote,
        color = palette.fgMuted
    )
    PendingList(facts.pending, facts.mode, hub, facts.live.provider)
}

private fun stateLine(t: FlowTask, result: TaskResult?, done: String?, open: Boolean, running: Boolean) = when {
    !t.merged -> restLine(t, running)
    open -> done
    else -> doneLine(t, result)
}

private fun doneTap(open: Boolean) = if (open) "Fold" else "Show commits"

private fun workTap(hub: Hub, facts: BuildFacts, t: FlowTask, helper: RunningAgent?) = when {
    helper != null -> Tap("Open the helper") { facts.onOpenAgent(helper.id) }
    t.state == "working" && t.agentId == null -> Tap("Transcript") { hub.showTranscript(facts.live.id) }
    else -> null
}

// The number, the title over at most two lines until opened with what is below it, and since when or a tick.
@Composable
private fun TaskLine(t: FlowTask, time: String, tap: Tap?, open: Boolean, below: @Composable () -> Unit) {
    val click = tap?.let { Modifier.clickable(onClickLabel = it.label, onClick = it.go) }
        ?: Modifier.semantics(mergeDescendants = true) {}
    Row(
        // Alone, a title of one line is in the row's middle; with more the number stays at its first line.
        Modifier.fillMaxWidth().heightIn(min = Tokens.touch).then(click)
            .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4).wrapContentHeight(),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        FirstLine(Modifier.widthIn(min = Tokens.leadWidth)) {
            Text("${t.n}", style = Type.meta, color = palette.fgMuted)
        }
        Column(Modifier.weight(1f)) {
            val title = plainTitle(t.text)
            val color = if (t.active || t.merged) palette.fg else palette.fgMuted
            if (open) {
                Text(title, style = Type.body, color = color)
            } else {
                OneLine(title, style = Type.body, color = color, inRow = tap != null, lines = ROW_TITLE_LINES)
            }
            below()
        }
        if (time.isNotEmpty()) FirstLine { Text(time, style = Type.meta, color = palette.fgMuted) }
        if (t.merged) FirstLine { TileworkIcon("check", "Done", Tokens.icon, tint = palette.fgMuted) }
    }
}

// As high as the first line of the title beside it.
@Composable
private fun FirstLine(modifier: Modifier = Modifier, content: @Composable () -> Unit) =
    Box(modifier.height(Tokens.leadWidth), contentAlignment = Alignment.CenterStart) { content() }

@Composable
private fun Meta(text: String?) {
    if (!text.isNullOrEmpty()) Text(text, style = Type.meta, color = palette.fgMuted)
}

// The main agent has its task since the last round ended.
@Composable
private fun workTime(facts: BuildFacts, t: FlowTask, helper: RunningAgent?): String {
    val since = when {
        t.state != "working" -> null
        t.agentId == null -> facts.run.rounds.lastOrNull()?.at ?: facts.run.startedAt
        else -> helper?.startedAt
    }
    return rememberMinutes(since, null)
}

// Who works on it and their latest step.
@Composable
private fun WorkLine(facts: BuildFacts, t: FlowTask, helper: RunningAgent?) {
    val step = if (t.agentId == null) facts.live.now?.text else helper?.step
    OneLine(
        listOfNotNull(t.agent, step?.ifEmpty { null }).joinToString(" \u00b7 "),
        style = Type.meta,
        color = palette.fgMuted,
        inRow = true
    )
}

// "2h 4m" since then, until the end when there is one; empty in the first minute. Drawn again only when it changes.
@Composable
internal fun rememberMinutes(since: Long?, until: Long?): String {
    val now = rememberNow(since != null && until == null)
    val text by remember(since, until, now) {
        derivedStateOf {
            since?.takeIf { it > 0 }?.let { workedMinutes((until ?: now.value) - it).trim() }.orEmpty()
        }
    }
    return text
}

// What a blocked task without a question waits for: Resume, in the task itself.
@Composable
private fun Blocked(hub: Hub, facts: BuildFacts) {
    Row(
        Modifier.fillMaxWidth().padding(start = TASK_TEXT, end = Tokens.listPad, bottom = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        if (facts.run.state == "paused") ResumeButton(hub, facts.run, "Resume")
        Button(
            "Open spec",
            { hub.openSpec(facts.run, facts.live.id) },
            size = ButtonSize.Sm
        )
    }
}

internal fun Hub.openSpec(run: ChatRun, chat: String) {
    shell.spec.value = SpecLink(run.spec.orEmpty(), chat)
}

@Composable
internal fun ResumeButton(
    hub: Hub,
    run: ChatRun,
    label: String,
    variant: ButtonVariant = ButtonVariant.Filled
) = Button(
    label,
    { hub.runControl(run, "resume") },
    variant = variant,
    size = ButtonSize.Sm,
    enabled = !hub.readOnly
)
