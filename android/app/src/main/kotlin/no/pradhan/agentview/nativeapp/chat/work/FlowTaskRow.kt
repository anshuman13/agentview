package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.runControl
import no.pradhan.agentview.nativeapp.chat.composer.PendingList
import no.pradhan.agentview.nativeapp.chat.running.RunningAgent
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.ItemRow
import no.pradhan.agentview.nativeapp.codex.autopilot.BUILD_APPROVE
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.ops.elapsed
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.rememberNow

private const val STEPS_SHOWN = 6

// What the rows need of the chat around them.
internal class BuildFacts(
    val live: LiveChat,
    val run: ChatRun,
    val items: List<Item>,
    val agents: List<RunningAgent>,
    val pending: List<Pending>,
    val mode: String,
    val onOpenAgent: (String) -> Unit
) {
    // The newest steps of the turn that runs.
    val steps get() = items.takeLastWhile { it !is Item.User }.takeLast(STEPS_SHOWN)
}

@Composable
internal fun TaskRow(hub: Hub, facts: BuildFacts, row: FlowRow.Task, result: TaskResult?) {
    val t = row.task
    val helper = facts.agents.firstOrNull { it.id == t.agentId }
    val main = t.state == "working" && t.agentId == null
    Column {
        ListRow(
            "${t.n}. ${t.text}",
            taskMeta(facts, t, result, helper),
            leading = { TaskDot(t) },
            muted = t.state == "waiting",
            onClick = when {
                helper?.loaded == true -> ({ facts.onOpenAgent(helper.id) })
                main -> ({ hub.buildTasks.value = null })
                else -> null
            }
        )
        if (t.needs) Blocked(hub, facts)
        if (!t.active || t.needs) return@Column
        Column(Modifier.padding(start = Tokens.listPad + Tokens.leadWidth + Tokens.sp8, end = Tokens.listPad)) {
            StepBar(t)
            Spacer(Modifier.padding(bottom = Tokens.sp4))
        }
        if (main && row.open) Steps(hub, facts)
    }
}

// Under a task: what came of it, or who works on it, their latest step and since when.
@Composable
private fun taskMeta(facts: BuildFacts, t: FlowTask, result: TaskResult?, helper: RunningAgent?): String? {
    val now = rememberNow(t.state == "working")
    val lines = when (t.state) {
        "merged" -> listOf(result?.line, proofText(t) ?: result?.commit)
        "working" -> listOf(workLine(facts, t, helper) { now.value }, t.loop)
        "started" -> listOf("Started, no agent on it now", t.loop)
        "built" -> listOf("Built, waits for its test")
        "blocked" -> listOf(t.why, t.loop)
        else -> listOf(t.loop)
    }
    return lines.filter { !it.isNullOrEmpty() }.joinToString("\n").ifEmpty { null }
}

// The main agent has its task since the last round ended.
private fun workLine(facts: BuildFacts, t: FlowTask, helper: RunningAgent?, now: () -> Long): String {
    val main = t.agentId == null
    val step = if (main) facts.live.now?.text else helper?.step
    val since = if (main) facts.run.rounds.lastOrNull()?.at ?: facts.run.startedAt else helper?.startedAt
    val time = since?.takeIf { it > 0 }?.let { elapsed(now() - it) }
    return listOfNotNull(t.agent, step?.ifEmpty { null }, time).joinToString(" \u00b7 ")
}

// The answer a blocked task waits for, or Resume, in the task itself.
@Composable
private fun Blocked(hub: Hub, facts: BuildFacts) {
    if (facts.pending.isNotEmpty()) return PendingList(facts.pending, facts.mode, hub, facts.live.provider)
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4, Alignment.End)
    ) {
        Button("Messages", { hub.buildTasks.value = null }, size = ButtonSize.Sm)
        if (facts.run.state == "paused") ResumeButton(hub, facts.run)
    }
}

@Composable
internal fun ResumeButton(hub: Hub, run: ChatRun) = Button(
    if (run.why == BUILD_APPROVE) "Build all" else "Resume",
    { hub.runControl(run, "resume") },
    variant = ButtonVariant.Filled,
    size = ButtonSize.Sm,
    enabled = !hub.readOnly
)

@Composable
private fun Steps(hub: Hub, facts: BuildFacts) =
    Column(
        Modifier.fillMaxWidth().padding(
            start = Tokens.listPad + Tokens.leadWidth,
            end = Tokens.listPad,
            bottom = Tokens.sp4
        )
    ) {
        facts.steps.forEach {
            ItemRow(
                hub,
                it,
                facts.live.id,
                facts.live.cwd,
                settled = false,
                onOpenAgent = facts.onOpenAgent,
                readOnly = true
            )
        }
    }
