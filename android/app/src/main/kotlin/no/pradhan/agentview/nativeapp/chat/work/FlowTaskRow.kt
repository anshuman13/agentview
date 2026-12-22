package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import no.pradhan.agentview.nativeapp.app.SpecLink
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.runControl
import no.pradhan.agentview.nativeapp.chat.composer.PendingList
import no.pradhan.agentview.nativeapp.chat.running.RunningAgent
import no.pradhan.agentview.nativeapp.chat.workedMinutes
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.OneLine
import no.pradhan.agentview.nativeapp.ui.ROW_TITLE_LINES
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberNow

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

// A task's row. A tap on a helper's task opens its agent page, on the main agent's the messages, on a merged one its
// result and commits.
@Composable
internal fun TaskRow(hub: Hub, facts: BuildFacts, t: FlowTask, result: TaskResult?) {
    val helper = facts.agents.firstOrNull { it.id == t.agentId }
    var open by rememberSaveable(facts.live.id, t.text) { mutableStateOf(false) }
    val done = doneText(t, result)
    val tap = if (done == null) workTap(hub, facts, t, helper) else Tap(doneTap(open)) { open = !open }
    Column {
        TaskLine(t, tap, open) {
            when {
                t.state == "working" -> WorkLine(facts, t, helper)
                t.merged -> Meta(if (open) done else doneLine(t, result))
                else -> Meta(restLine(t, facts.running))
            }
            Meta(t.loop)
        }
        if (t.needs) Blocked(hub, facts)
        if (showsSteps(t, facts.running)) StepBar(t)
    }
}

private fun doneTap(open: Boolean) = if (open) "Fold" else "Show commits"

private fun workTap(hub: Hub, facts: BuildFacts, t: FlowTask, helper: RunningAgent?) = when {
    helper?.loaded == true -> Tap("Open the helper") { facts.onOpenAgent(helper.id) }
    t.state == "working" && t.agentId == null -> Tap("Messages") { hub.buildTasks.value = null }
    else -> null
}

// The mark, the number and title over at most two lines until opened, what is below it, and since when.
@Composable
private fun TaskLine(t: FlowTask, tap: Tap?, open: Boolean, below: @Composable () -> Unit) {
    val click = tap?.let { Modifier.clickable(onClickLabel = it.label, onClick = it.go) }
        ?: Modifier.semantics(mergeDescendants = true) {}
    Row(
        // Alone, a title of one line is in the row's middle; with more the mark stays at its first line.
        Modifier.fillMaxWidth().heightIn(min = Tokens.touch).then(click)
            .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4).wrapContentHeight(),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        TaskMark(t)
        Column(Modifier.weight(1f)) {
            val grey = SpanStyle(color = av.fgMuted)
            val title = remember(t.n, t.text, grey) {
                buildAnnotatedString {
                    withStyle(grey) { append("${t.n}  ") }
                    append(t.text)
                }
            }
            val color = if (t.active) av.fg else av.fgMuted
            if (open) {
                Text(title, style = Type.body, color = color)
            } else {
                OneLine(title, style = Type.body, color = color, inRow = tap != null, lines = ROW_TITLE_LINES)
            }
            below()
        }
    }
}

@Composable
private fun Meta(text: String?) {
    if (!text.isNullOrEmpty()) Text(text, style = Type.meta, color = av.fgMuted)
}

// Who works on it, their latest step and since when. The main agent has its task since the last round ended.
@Composable
private fun WorkLine(facts: BuildFacts, t: FlowTask, helper: RunningAgent?) {
    val main = t.agentId == null
    val step = if (main) facts.live.now?.text else helper?.step
    val since = if (main) facts.run.rounds.lastOrNull()?.at ?: facts.run.startedAt else helper?.startedAt
    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        OneLine(
            listOfNotNull(t.agent, step?.ifEmpty { null }).joinToString(" \u00b7 "),
            Modifier.weight(1f),
            style = Type.meta,
            color = av.fgMuted,
            inRow = true
        )
        val time = rememberMinutes(since, null)
        if (time.isNotEmpty()) Text(time, style = Type.meta, color = av.fgMuted)
    }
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

// The answer a blocked task waits for, or Resume, in the task itself.
@Composable
private fun Blocked(hub: Hub, facts: BuildFacts) {
    if (facts.pending.isNotEmpty()) return PendingList(facts.pending, facts.mode, hub, facts.live.provider)
    Row(
        Modifier.fillMaxWidth().padding(start = TASK_TEXT, end = Tokens.listPad, bottom = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        if (facts.run.state == "paused") ResumeButton(hub, facts.run, "Resume")
        Button(
            "Open spec",
            { hub.openSpec(facts.run, facts.live.id) },
            variant = ButtonVariant.Gray,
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
