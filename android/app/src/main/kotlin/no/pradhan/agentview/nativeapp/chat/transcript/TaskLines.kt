package no.pradhan.agentview.nativeapp.chat.transcript

import android.provider.Settings
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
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
import no.pradhan.agentview.nativeapp.ui.Divider
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.rememberNow
import no.pradhan.agentview.nativeapp.ui.select

// The turn's tasks from set_status as small lines, and on the right a button that opens the turn's tool calls on their
// own screen (web Transcript.tsx Tasks). A long press opens the turn row menu with the claims the turn read and
// proposed and the memories it wrote.
@Composable
internal fun TaskLines(hub: Hub, fold: FoldRow.Fold, cwd: String, live: Boolean, onOpenWork: (String) -> Unit) {
    val steps = shownSteps(fold, live)
    hub.transcriptView.collectAsStateWithLifecycle().value
    hub.chatViews.collectAsStateWithLifecycle().value
    val view = hub.chatView()
    val thinking = if (live || foldOpen(view, "thinking")) fold.thought else ""
    if (taskLinesEmpty(fold, steps, thinking)) return
    var shown by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.gapXs)) {
        TurnHead(fold, shown, { shown = if (shown == it) "" else it }) {
            TaskChips(fold, steps, if (live) runningStep(fold.hidden, cwd) else "", onOpenWork)
        }
        if (thinking.isNotEmpty()) ThoughtLine(thinking)
        ClaimLists(hub, fold, cwd, shown) { shown = "" }
        if (steps.isNotEmpty()) StepList(fold, steps, live)
    }
}

@Composable
private fun ThoughtLine(thinking: String) = Text(
    thinking,
    style = Type.footnote,
    color = av.fgMuted,
    fontStyle = FontStyle.Italic,
    maxLines = 1,
    overflow = TextOverflow.Ellipsis
)

// The task head; a long press opens the turn row menu, one item per claim or memory list, checked while that
// list shows.
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TurnHead(fold: FoldRow.Fold, shown: String, onPick: (String) -> Unit, content: @Composable () -> Unit) {
    val items = claimItems(fold)
    var open by remember { mutableStateOf(false) }
    val press = if (items.isEmpty()) Modifier else Modifier.combinedClickable(onLongClick = { open = true }) {}
    Box(press) {
        content()
        Menu(open, { open = false }) {
            items.forEach { (list, label) ->
                MenuItem(label, "", {
                    open = false
                    onPick(list)
                }, checked = shown == list)
            }
        }
    }
}

// The list the turn row menu opened: the claims read or proposed under the task head, or the Memory sheet.
@Composable
private fun ClaimLists(hub: Hub, fold: FoldRow.Fold, cwd: String, shown: String, onClose: () -> Unit) {
    when (shown) {
        "used" -> UsedClaims(hub, fold.claims)
        "proposed" -> ProposedClaims(hub, fold.proposed)
        "remembered" -> {
            val files by hub.store.state.select { it.session?.instructionFiles.orEmpty() }
            MemorySheet(hub, cwd, files, fold.remembered.singleOrNull(), onClose)
        }
    }
}

// The task count and the tools link with the edit marks.
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TaskChips(
    fold: FoldRow.Fold,
    steps: List<StatusStep>,
    doing: String,
    onOpenWork: (String) -> Unit
) {
    FlowRow(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        itemVerticalAlignment = Alignment.CenterVertically
    ) {
        if (steps.isNotEmpty()) Text(stepsLabel(steps), style = Type.footnote, color = av.fgMuted)
        if (stepsToolsDot(fold, steps)) Text("·", style = Type.footnote, color = av.fgMuted)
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
    AvIcon("chevron-right", null, Tokens.sp6, tint = av.fgMuted)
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
                s.done -> StepLine({ AvIcon("check", null, Tokens.sp6, tint = av.ok) }, s.title, av.fg)
                s == current -> StepLine(spin, fold.now.ifEmpty { s.title }, av.fgStrong)
                else -> StepLine(
                    { AvIcon("circle-large-outline", null, Tokens.sp6, tint = av.fgFaint) },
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
        Box(Modifier.padding(top = Tokens.gapXs)) { icon() }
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
        Modifier.height(Tokens.sp6),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.gapXs)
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
