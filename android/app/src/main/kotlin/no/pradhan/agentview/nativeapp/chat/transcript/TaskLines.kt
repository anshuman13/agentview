package no.pradhan.agentview.nativeapp.chat.transcript

import android.provider.Settings
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import no.pradhan.agentview.nativeapp.app.DeepLink
import no.pradhan.agentview.nativeapp.app.claimRoute
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.chatView
import no.pradhan.agentview.nativeapp.chat.MemorySheet
import no.pradhan.agentview.nativeapp.ops.turnMeter
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.Divider
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.rememberNow
import no.pradhan.agentview.nativeapp.ui.select

// The turn's tasks from set_status as small lines, and on the right a button that opens the turn's tool calls on their
// own screen (web Transcript.tsx Tasks).
@Composable
internal fun TaskLines(hub: Hub, fold: FoldRow.Fold, cwd: String, live: Boolean, onOpenWork: (String) -> Unit) {
    val steps = shownSteps(fold, live)
    hub.transcriptView.collectAsStateWithLifecycle().value
    hub.chatViews.collectAsStateWithLifecycle().value
    val view = hub.chatView()
    val thinking = if (live || foldOpen(view, "thinking")) fold.thought else ""
    if (taskLinesEmpty(fold, steps, thinking)) return
    var reading by remember { mutableStateOf(false) }
    var proposing by remember { mutableStateOf(false) }
    var memory by remember { mutableStateOf(false) }
    if (memory) {
        val files by hub.store.state.select { it.session?.instructionFiles.orEmpty() }
        MemorySheet(hub, cwd, files, fold.remembered.singleOrNull()) { memory = false }
    }
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp1)) {
        TaskChips(
            fold, steps,
            if (live) {
                runningStep(
                    fold.hidden,
                    cwd
                )
            } else {
                ""
            },
            reading, proposing, { reading = !reading }, { proposing = !proposing }, { memory = true }, onOpenWork
        )
        if (thinking.isNotEmpty()) {
            Text(
                thinking,
                style = Type.footnote,
                color = av.fgMuted,
                fontStyle = FontStyle.Italic,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        if (reading) UsedClaims(hub, fold.claims)
        if (proposing) ProposedClaims(hub, fold.proposed)
        if (steps.isNotEmpty()) StepList(fold, steps, live)
    }
}

// The task count, the claim and memory chips, and the tools link with the edit marks.
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TaskChips(
    fold: FoldRow.Fold,
    steps: List<StatusStep>,
    doing: String,
    reading: Boolean,
    proposing: Boolean,
    onReading: () -> Unit,
    onProposing: () -> Unit,
    onMemory: () -> Unit,
    onOpenWork: (String) -> Unit
) {
    FlowRow(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp3),
        itemVerticalAlignment = Alignment.CenterVertically
    ) {
        if (steps.isNotEmpty()) Text(stepsLabel(steps), style = Type.footnote, color = av.fgMuted)
        if (stepsToolsDot(fold, steps)) Text("·", style = Type.footnote, color = av.fgMuted)
        if (fold.claims.isNotEmpty()) Chip("Used ${plural(fold.claims.size, "claim")}", onReading, on = reading)
        if (fold.proposed.isNotEmpty()) {
            Chip(
                "Proposed ${plural(fold.proposed.size, "claim")}",
                onProposing,
                on = proposing
            )
        }
        if (fold.remembered.isNotEmpty()) {
            Chip(
                "Remembered ${plural(fold.remembered.size, "memory", "memories")}",
                onMemory
            )
        }
        if (fold.work.tools > 0) {
            Row(
                Modifier.weight(1f, fill = false).heightIn(min = Tokens.touchSm).clickable { onOpenWork(fold.id) },
                verticalAlignment = Alignment.CenterVertically,
            ) { ToolsLink(fold.work.tools, doing) }
            EditMarks(fold.work.add, fold.work.del)
        }
    }
}

@Composable
private fun RowScope.ToolsLink(tools: Int, doing: String) {
    if (doing.isNotEmpty()) {
        WorkDots()
        Text(
            doing,
            Modifier.padding(start = Tokens.sp2).weight(1f, fill = false),
            style = Type.footnote,
            color = av.fgStrong,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    } else {
        Text(
            "Used ${plural(tools, "tool")}",
            style = Type.footnote,
            color = av.fgMuted,
            maxLines = 1,
            softWrap = false
        )
    }
    AvIcon("chevron-right", null, Tokens.sp5, tint = av.fgMuted)
}

// The claims the turn read; a tap opens the claim (or what replaced it).
@Composable
private fun UsedClaims(hub: Hub, claims: List<Claim>) {
    val facts by hub.codex.state.select { it.facts }
    claims.forEach { c ->
        val used = usedClaim(facts, c)
        val fact = used.open
        val tap = if (fact == null) {
            Modifier
        } else {
            Modifier.heightIn(
                min = Tokens.touchSm
            ).clickable { hub.link.value = DeepLink(codexRoute = claimRoute(fact)) }
        }
        Text(used.text, tap.padding(start = Tokens.sp8), style = Type.footnote, color = av.fgMuted)
    }
}

@Composable
private fun ProposedClaims(hub: Hub, proposed: List<Proposal>) {
    val facts by hub.codex.state.select { it.facts }
    proposed.forEach { p ->
        Text(
            proposalLine(facts, p),
            Modifier.padding(start = Tokens.sp8),
            style = Type.footnote,
            color = av.fgMuted
        )
    }
}

// The task checklist sits in a framed list with a line between rows, as the Claude apps show a step's details.
@Composable
private fun StepList(fold: FoldRow.Fold, steps: List<StatusStep>, live: Boolean) {
    val current = if (live) steps.firstOrNull { !it.done } else null
    val spin = @Composable { WorkDots() }
    Column(
        Modifier.fillMaxWidth().clip(
            RoundedCornerShape(Tokens.radiusLg)
        ).border(Tokens.hairline, av.borderCard, RoundedCornerShape(Tokens.radiusLg))
    ) {
        steps.forEachIndexed { i, s ->
            if (i > 0) Divider(thickness = Tokens.hairline, color = av.borderCard)
            when {
                s.done -> StepLine({ AvIcon("check", null, Tokens.sp5, tint = av.ok) }, s.title, av.fg)
                s == current -> StepLine(spin, fold.now.ifEmpty { s.title }, av.fgStrong)
                else -> StepLine(
                    { AvIcon("circle-large-outline", null, Tokens.sp5, tint = av.fgFaint) },
                    s.title,
                    av.fgMuted
                )
            }
        }
        if (live && current == null && fold.now.isNotEmpty()) {
            Divider(thickness = Tokens.hairline, color = av.borderCard)
            StepLine(spin, fold.now, av.fgStrong)
        }
    }
}

@Composable
private fun StepLine(icon: @Composable () -> Unit, text: String, color: Color) =
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.sp6, vertical = Tokens.sp4),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        Box(Modifier.padding(top = Tokens.sp1)) { icon() }
        Text(text, style = Type.footnote, color = color)
    }

// The working dots under a running turn, with how long it has run and the output tokens streamed so far (web
// Transcript.tsx Working).
@Composable
internal fun Working(hub: Hub) {
    val turn by hub.store.state.select { it.session?.turn }
    val now by rememberNow(turn != null)
    val meta = turnMeter(turn, now)
    Row(
        Modifier.gap(Tokens.sp24).semantics(mergeDescendants = true) { contentDescription = "Working" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        WorkDots()
        if (meta.isNotEmpty()) Text(meta, style = Type.footnote, color = av.fgMuted, maxLines = 1)
    }
}

// Two accent dots pulsing in turn, the Claude apps' mark for a running step; still when animations are off.
@Composable
internal fun WorkDots() {
    val resolver = LocalContext.current.contentResolver
    val moving = remember(
        resolver
    ) { Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f }
    val t = rememberInfiniteTransition(label = "work")
    val phase = if (moving) {
        t.animateFloat(
            0f,
            1f,
            infiniteRepeatable(tween(Tokens.dur * 8)),
            label = "phase"
        ).value
    } else {
        0.5f
    }
    Row(
        Modifier.height(Tokens.sp5),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp1)
    ) {
        listOf(0f, 0.5f).forEach { off ->
            val x = (phase + off) % 1f
            Box(
                Modifier.size(
                    Tokens.sp2
                ).alpha(0.35f + 0.65f * (1f - kotlin.math.abs(2f * x - 1f))).clip(CircleShape).background(av.accent)
            )
        }
    }
}
