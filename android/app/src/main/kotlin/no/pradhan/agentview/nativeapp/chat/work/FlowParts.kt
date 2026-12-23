package no.pradhan.agentview.nativeapp.chat.work

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The lane over its next tasks, or a line about the tasks above it, in line with their titles.
@Composable
internal fun LaneTitle(title: String) = Text(
    title,
    Modifier.fillMaxWidth().padding(start = TASK_TEXT, end = Tokens.listPad, top = Tokens.sp4),
    style = Type.footnote,
    color = av.fgMuted
)

// Where a task's text starts.
internal val TASK_TEXT = Tokens.listPad + Tokens.leadWidth + Tokens.sp4

// Build, Test, Evaluate, Merge with the current one marked; nothing when nobody reported a step.
@Composable
internal fun StepBar(t: FlowTask) {
    val marks = stepMarks(t)
    if (marks.isEmpty()) return
    val at = marks.indexOf(StepMark.Now)
    val said = if (at < 0) "Build done" else "Step ${at + 1} of ${marks.size}, ${FLOW_STEPS[at]}"
    Row(
        Modifier.fillMaxWidth().padding(start = TASK_TEXT, end = Tokens.listPad, bottom = Tokens.sp6)
            .clearAndSetSemantics { contentDescription = said },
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
