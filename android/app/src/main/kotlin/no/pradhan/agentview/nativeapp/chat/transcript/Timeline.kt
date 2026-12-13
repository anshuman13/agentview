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
import androidx.compose.ui.text.style.TextOverflow
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.chat.composer.DiffView
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.PrefsKeyValue
import no.pradhan.agentview.nativeapp.net.billing
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.RailRow
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.lineDiff
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.workspace.langOf

// A turn's tool steps as a timeline under its tasks (web chat/transcript/timeline/Timeline.tsx): a summary line that
// folds them, open while the turn runs and closed once it ends unless this phone opened or closed it, and an icon that
// opens them on the Tool calls screen.

// A tool item's dot; web timelineItems.ts itemState says the same.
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

// A fold's tool items as the shared timeline rules take them.
fun timelineInput(hidden: List<Item>, live: Boolean): List<TimelineInput> = hidden.mapNotNull {
    when (it) {
        is Item.Step -> TimelineInput(it.id, it.use.name, itemState(it, live))
        is Item.File -> TimelineInput(it.id, it.uses.firstOrNull()?.name ?: "Edit", itemState(it, live))
        is Item.Agent -> TimelineInput(it.id, it.use.name, itemState(it, live), agent = true)
        else -> null
    }
}

private fun dotColor(s: StepState): @Composable () -> Color = {
    when (s) {
        StepState.Done -> av.ok
        StepState.Failed -> av.err
        StepState.Blocked -> av.warn
        StepState.Running -> av.accent
        StepState.Stopped -> av.fgFaint
    }
}

private val STATE_WORD = mapOf(
    StepState.Running to "Running",
    StepState.Done to "Done",
    StepState.Failed to "Failed",
    StepState.Blocked to "Blocked",
    StepState.Stopped to "Stopped",
)

// One timeline row: its dot on the rail, one line that opens in place, and what it shows open.
@Composable
internal fun RailLine(
    key: String,
    state: StepState,
    text: AnnotatedString,
    end: @Composable () -> Unit = {},
    textColor: Color = av.fg,
    body: (@Composable () -> Unit)? = null,
) {
    var open by rememberSaveable(key) { mutableStateOf(false) }
    RailRow(dotColor(state)(), if (state == StepState.Running) av.accentSoft else null, STATE_WORD.getValue(state)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = Tokens.sizeXl).then(
                if (body != null) Modifier.clickable { open = !open } else Modifier
            ),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
        ) {
            Text(
                text,
                Modifier.weight(1f),
                style = Type.subheadline,
                color = textColor,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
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
private fun EndText(text: String, color: Color = av.fgMuted) =
    Text(
        text,
        Modifier.widthIn(max = Tokens.fieldW / 2),
        style = Type.footnote,
        color = color,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis
    )

// A step or an edited file as one line; the command, input and output only show open.
@Composable
internal fun TurnStep(it: Item, live: Boolean, cwd: String) {
    when (it) {
        is Item.File -> FileLine(it, live, cwd)
        is Item.Step -> StepLine(it, live, cwd)
        else -> {}
    }
}

@Composable
private fun FileLine(it: Item.File, live: Boolean, cwd: String) {
    val state = itemState(it, live)
    val verb = if (it.uses.any { u -> u.name == "Write" }) "Wrote" else "Edited"
    RailLine(
        "tl:${it.id}",
        state,
        labelText(verb, relPath(it.path, cwd), av.fgMuted),
        end = { if (it.error != null) EndText(it.error, av.err) else EditMarks(it.add, it.del) },
        textColor = if (state == StepState.Failed) av.err else av.fg,
    ) {
        Column(Modifier.padding(vertical = Tokens.sp2), verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
            val diffs = remember(it.uses) { it.uses.flatMap { u -> editPairs(u).map { (a, b) -> lineDiff(a, b) } } }
            for (d in diffs) DiffView(d, langOf(it.path))
        }
    }
}

@Composable
private fun StepLine(it: Item.Step, live: Boolean, cwd: String) {
    val state = itemState(it, live)
    val r: ChatEvent? = it.result
    val label = stepLabel(it.use.name, it.use.input, cwd, r)
    val dur = r?.let { res -> duration(res.at - it.use.at) } ?: ""
    val err = if (state == StepState.Failed) firstLine(r?.text ?: "") else ""
    val end = err.ifEmpty { label.note ?: dur }
    RailLine(
        "tl:${it.id}",
        state,
        labelText(label.verb, label.obj, av.fgMuted),
        end = { if (end.isNotEmpty()) EndText(end, if (err.isNotEmpty()) av.err else av.fgMuted) },
        textColor = if (state == StepState.Failed) av.err else av.fg,
    ) { ToolDetail(it.use, r) }
}

@Composable
internal fun TurnSteps(hub: Hub, fold: FoldRow.Fold, cwd: String, live: Boolean, onOpenWork: (String) -> Unit) {
    if (fold.work.tools == 0) return
    val kv = remember(hub) { PrefsKeyValue(hub.prefs) }
    val key = "timeline:${fold.id}"
    var saved by remember(key) { mutableStateOf(savedBox(kv, key)) }
    val open = saved ?: live
    Column {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier.weight(1f).heightIn(min = Tokens.touchSm).clickable {
                    saved = !open
                    saveBox(kv, key, !open)
                },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
            ) {
                AvIcon(if (open) "chevron-down" else "chevron-right", null, Tokens.iconSm, tint = av.fgMuted)
                TurnStepsTitle(hub, fold, cwd, live)
            }
            IconBtn("link-external", "Tool calls", { onOpenWork(fold.id) }, iconSize = Tokens.iconSm)
        }
        if (open) TurnStepRows(fold, cwd, live)
    }
}

// The summary line: the running step with the work dots while one runs, else the turn's work title.
@Composable
private fun TurnStepsTitle(hub: Hub, fold: FoldRow.Fold, cwd: String, live: Boolean) {
    val provider by hub.store.state.select { it.session?.provider }
    val doing = if (live) runningStep(fold.hidden, cwd) else ""
    if (doing.isNotEmpty()) {
        WorkDots()
        Text(doing, style = Type.footnote, color = av.fgStrong, maxLines = 1, overflow = TextOverflow.Ellipsis)
        return
    }
    val title = workTitle(fold.work, live, billing(provider))
    val err = av.err
    Text(
        buildAnnotatedString {
            if (title.failed.isNotEmpty()) {
                pushStyle(androidx.compose.ui.text.SpanStyle(color = err))
                append(title.failed)
                pop()
                if (title.text.isNotEmpty()) append(" \u00b7 ")
            }
            append(listOf(title.text, title.detail).filter { s -> s.isNotEmpty() }.joinToString(" \u00b7 "))
        },
        style = Type.footnote,
        color = av.fgMuted,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis
    )
}

@Composable
private fun TurnStepRows(fold: FoldRow.Fold, cwd: String, live: Boolean) {
    val rows = remember(fold.hidden, live) { timelineRows(timelineInput(fold.hidden, live)) }
    val byId = remember(fold.hidden) { fold.hidden.associateBy { it.id } }
    Column {
        for (r in rows) {
            val items = r.ids.mapNotNull { byId[it] }
            when (r) {
                is TimelineRow.Agents -> TurnAgents(items.filterIsInstance<Item.Agent>())
                is TimelineRow.Explored -> RailLine(
                    "tl:${r.ids.first()}",
                    StepState.Done,
                    AnnotatedString(r.label)
                ) {
                    Column { items.forEach { TurnStep(it, live, cwd) } }
                }
                is TimelineRow.Step -> items.firstOrNull()?.let { TurnStep(it, live, cwd) }
            }
        }
    }
}

// The agents a turn started together, at the place they started.
@Composable
internal fun TurnAgents(agents: List<Item.Agent>) {
    agents.forEach { a ->
        RailLine(
            "tl:${a.id}",
            itemState(a, false),
            AnnotatedString(a.use.input.s("description").ifEmpty { "Sub-agent" })
        )
    }
}
