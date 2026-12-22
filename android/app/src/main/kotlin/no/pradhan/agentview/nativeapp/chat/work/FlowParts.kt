package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.dashedBorder

// Teal where an agent works, orange where it needs you; merged, waiting and set aside differ by fill and edge only.
@Composable
internal fun TaskDot(t: FlowTask) {
    val dot = Modifier.size(Tokens.sp6).clip(CircleShape)
    Box(
        when {
            t.needs -> dot.background(av.warn)
            t.state == "working" -> dot.background(av.agent)
            t.state == "started" -> dot.border(Tokens.hairline, av.fgMuted, CircleShape)
            t.merged -> dot.background(av.fgMuted)
            t.state == "built" -> dot.dashedBorder(Tokens.hairline, av.fgMuted, Tokens.sp6)
            else -> dot.border(Tokens.hairline, av.borderStrong, CircleShape)
        }
    )
}

// A lane's name, how many of its tasks are merged and a dot per task. A tap shows or folds its tasks.
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun LaneHead(lane: FlowLane, open: Boolean, onToggle: () -> Unit) = Column(
    Modifier.fillMaxWidth()
        .clickable(onClickLabel = if (open) "Fold" else "Show tasks", onClick = onToggle)
        .heightIn(min = Tokens.touch)
        .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp4, Alignment.CenterVertically)
) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            lane.title.ifEmpty { "Tasks" },
            Modifier.weight(1f),
            style = Type.callout,
            color = if (lane.needs) av.warn else av.fgMuted
        )
        Badge("${lane.merged} of ${lane.tasks.size}", BadgeTone.Quiet)
    }
    FlowRow(
        Modifier.clearAndSetSemantics { contentDescription = "${lane.merged} of ${lane.tasks.size} merged" },
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) { lane.tasks.forEach { TaskDot(it) } }
}

// Build, Test, Evaluate, Merge with the current one marked; nothing when nobody reported a step.
@Composable
internal fun StepBar(t: FlowTask) {
    val marks = stepMarks(t)
    if (marks.isEmpty()) return
    val at = marks.indexOf(StepMark.Now)
    val said = if (at < 0) "Build done" else "Step ${at + 1} of ${marks.size}, ${FLOW_STEPS[at]}"
    Row(
        Modifier.fillMaxWidth().padding(top = Tokens.sp4).clearAndSetSemantics { contentDescription = said },
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp2)
    ) {
        marks.forEachIndexed { i, mark ->
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Tokens.sp2)) {
                val color = when {
                    mark == StepMark.Done -> av.fgMuted
                    mark == StepMark.Now && t.state == "working" -> av.agent
                    mark == StepMark.Now -> av.borderStrong
                    else -> av.border
                }
                Box(
                    Modifier.fillMaxWidth().height(Tokens.sp2)
                        .background(color, RoundedCornerShape(Tokens.radiusPill))
                )
                Text(
                    FLOW_STEPS[i],
                    style = Type.label,
                    color = if (mark == StepMark.Now) av.fg else av.fgMuted
                )
            }
        }
    }
}

// How many helpers a task may use, 0 to 5. It hands over a step, not the new number: two quick taps can come before the
// row is drawn again.
@Composable
internal fun HelpersRow(n: Int, meta: String?, onStep: (Int) -> Unit) = ListRow(
    "Helpers: $n",
    meta,
    trailing = {
        IconBtn("remove", "Fewer helpers", { onStep(-1) }, enabled = n > 0)
        IconBtn("add", "More helpers", { onStep(1) }, enabled = n < MAX_SET_HELPERS)
    }
)

// shared/build/build.ts: what a build may use without a number of yours, and the most you can set.
const val BUILD_HELPERS = 1
const val MAX_SET_HELPERS = 5

fun stepHelpers(n: Int, step: Int) = (n + step).coerceIn(0, MAX_SET_HELPERS)
