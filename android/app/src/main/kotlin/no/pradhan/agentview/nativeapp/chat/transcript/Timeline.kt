package no.pradhan.agentview.nativeapp.chat.transcript

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.buildAnnotatedString
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.RailRow
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.railRowH
import io.github.anshuman13.tilework.rememberNow
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.agents.Agent
import no.pradhan.agentview.nativeapp.chat.agents.withLiveAgents
import no.pradhan.agentview.nativeapp.chat.composer.DiffView
import no.pradhan.agentview.nativeapp.chat.work.StepOutputs
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.lineDiff
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.workspace.langOf

// The step and agent lines the steps sheet lists (StepsSheet.kt).

// A tool item's dot.
fun itemState(it: Item, live: Boolean): StepState = when (it) {
    is Item.File -> stepState(!it.pending, it.error != null, it.denied, false, live)
    is Item.Agent -> if (it.running) {
        StepState.Running
    } else {
        stepState(it.result != null, it.result?.isError == true, isDenied(it.result), it.result?.stopped == true, live)
    }
    is Item.Step -> stepState(
        it.result != null,
        it.result?.isError == true,
        isDenied(it.result),
        it.result?.stopped == true,
        live
    )
    else -> StepState.Done
}

fun timelineInput(hidden: List<Item>, live: Boolean): List<TimelineInput> = hidden.mapNotNull {
    when (it) {
        is Item.Step -> TimelineInput(it.id, it.use.name, itemState(it, live), path = it.use.input.s("file_path"))
        is Item.File ->
            TimelineInput(it.id, it.uses.firstOrNull()?.name ?: "Edit", itemState(it, live), path = it.path)
        is Item.Agent -> TimelineInput(it.id, it.use.name, itemState(it, live), agent = true)
        else -> null
    }
}

private fun dotColor(s: StepState): @Composable () -> Color = {
    when (s) {
        StepState.Done -> palette.ok
        StepState.Failed -> palette.err
        StepState.Blocked -> palette.warn
        StepState.Running -> palette.fgMuted
        StepState.Stopped -> palette.fgFaint
    }
}

private val STATE_WORD = mapOf(
    StepState.Running to "Running",
    StepState.Done to "Done",
    StepState.Failed to "Failed",
    StepState.Blocked to "Blocked",
    StepState.Stopped to "Stopped",
)

@Composable
internal fun RailLine(
    key: String,
    state: StepState,
    text: AnnotatedString,
    end: @Composable () -> Unit = {},
    textColor: Color = palette.fg,
    sub: String = "",
    startOpen: Boolean = false,
    body: (@Composable () -> Unit)? = null,
) {
    var open by rememberSaveable(key) { mutableStateOf(startOpen) }
    val ring = if (state == StepState.Running) palette.infoContainer else null
    RailRow(dotColor(state)(), ring, STATE_WORD.getValue(state)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = railRowH).then(
                if (body != null) Modifier.clickable { open = !open } else Modifier
            ),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            Column(Modifier.weight(1f)) {
                Text(text, style = Type.subheadline, color = textColor)
                if (sub.isNotEmpty()) {
                    Text(sub, style = Type.footnote, color = palette.fgMuted)
                }
            }
            end()
        }
        if (open && body != null) body()
    }
}

private fun labelText(verb: String, obj: String, muted: Color) = buildAnnotatedString {
    if (verb.isNotEmpty()) {
        pushStyle(androidx.compose.ui.text.SpanStyle(color = muted))
        append("$verb ")
        pop()
    }
    append(obj)
}

@Composable
private fun EndText(text: String, color: Color = palette.fgMuted) =
    Text(
        text,
        Modifier.widthIn(max = Tokens.fieldW / 2),
        style = Type.footnote,
        color = color
    )

@Composable
internal fun TurnStep(it: Item, live: Boolean, cwd: String, outputs: StepOutputs, startOpen: Boolean = false) {
    when (it) {
        is Item.File -> FileLine(it, live, cwd, startOpen)
        is Item.Step -> StepLine(it, live, cwd, outputs, startOpen)
        else -> {}
    }
}

@Composable
private fun FileLine(it: Item.File, live: Boolean, cwd: String, startOpen: Boolean) {
    val state = itemState(it, live)
    val verb = if (it.uses.any { u -> u.name == "Write" }) "Wrote" else "Edited"
    RailLine(
        "tl:${it.id}",
        state,
        labelText(verb, relPath(it.path, cwd), palette.fgMuted),
        end = { if (it.error != null) EndText(it.error, palette.err) else EditMarks(it.add, it.del) },
        textColor = if (state == StepState.Failed) palette.err else palette.fg,
        startOpen = startOpen,
    ) {
        Column(Modifier.padding(vertical = Tokens.sp2), verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
            val diffs = remember(it.uses) { it.uses.flatMap { u -> editPairs(u).map { (a, b) -> lineDiff(a, b) } } }
            for (d in diffs) DiffView(d, langOf(it.path))
        }
    }
}

@Composable
private fun StepLine(it: Item.Step, live: Boolean, cwd: String, outputs: StepOutputs, startOpen: Boolean) {
    val state = itemState(it, live)
    val r: ChatEvent? = it.result
    val label = stepLabel(it.use, cwd, r)
    val dur = r?.let { res -> duration(res.at - it.use.at) } ?: ""
    val err = if (state == StepState.Failed) firstLine(r?.text ?: "") else ""
    val end = err.ifEmpty { label.note ?: dur }
    RailLine(
        "tl:${it.id}",
        state,
        labelText(label.verb, label.obj, palette.fgMuted),
        end = { if (end.isNotEmpty()) EndText(end, if (err.isNotEmpty()) palette.err else palette.fgMuted) },
        textColor = if (state == StepState.Failed) palette.err else palette.fg,
        startOpen = startOpen,
    ) { ToolDetail(it.use, r, outputs) }
}

// What an inline agent row counts.
fun agentFacts(a: Agent, now: Long) = AgentFacts(
    a.type,
    a.item.steps.count { it is Item.Step || it is Item.File || it is Item.Agent },
    a.info?.usage?.tokens,
    maxOf(0L, (a.endedAt ?: now) - a.startedAt),
)

@Composable
internal fun TurnAgents(
    hub: Hub,
    items: List<Item.Agent>,
    onOpenAgent: (String) -> Unit,
    agents: List<Agent>? = null
) {
    val view by hub.transcript.view.collectAsStateWithLifecycle()
    val liveList by hub.store.state.select { st -> st.live.firstOrNull { it.id == st.shownId }?.agentList.orEmpty() }
    val known = remember(agents, view.agents, liveList) {
        (agents ?: withLiveAgents(view.agents, liveList)).associateBy { it.id }
    }
    val now by rememberNow(items.any { it.running })
    var all by rememberSaveable(items.firstOrNull()?.id) { mutableStateOf(false) }
    val rows = items.mapNotNull { known[it.id] }
    val group = agentGroup(rows.map { agentFacts(it, now) })
    Column(Modifier.padding(start = Tokens.sp8)) {
        (if (all) rows else rows.take(group.shown)).forEach { a -> AgentLine(a, now, onOpenAgent) }
        if (group.more.isNotEmpty() && !all) {
            Text(
                group.more,
                Modifier.fillMaxWidth().heightIn(min = Tokens.touch).clickable { all = true }
                    .padding(start = Tokens.dot + Tokens.sp2 + Tokens.sp4, top = Tokens.sp2),
                style = Type.subheadline,
                color = palette.fgMuted
            )
        }
        if (group.combined.isNotEmpty()) {
            Text(
                group.combined,
                Modifier.padding(start = Tokens.dot + Tokens.sp2 + Tokens.sp4, top = Tokens.sp2),
                style = Type.footnote,
                color = palette.fgMuted
            )
        }
    }
}

@Composable
private fun AgentLine(a: Agent, now: Long, onOpenAgent: (String) -> Unit) {
    val muted = palette.fgMuted
    RailLine(
        "tl:${a.id}",
        itemState(a.item, false),
        AnnotatedString(a.description),
        end = { IconBtn("link-external", "Open in Agents", { onOpenAgent(a.id) }, iconSize = Tokens.iconSm) },
        sub = agentMeta(agentFacts(a, now)),
    ) {
        if (a.status == "running") {
            Text(a.info?.progress ?: a.lastStep.ifEmpty { "Starting\u2026" }, style = Type.footnote, color = muted)
        } else {
            Markdown(a.item.result?.text?.ifEmpty { null } ?: "(no report)")
        }
    }
}
