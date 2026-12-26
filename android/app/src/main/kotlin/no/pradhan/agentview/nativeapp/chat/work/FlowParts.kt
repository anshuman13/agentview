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
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette

// The lane over its next tasks, or a line about the tasks above it, in line with their titles.
@Composable
internal fun LaneTitle(title: String) = Text(
    title,
    Modifier.fillMaxWidth().padding(start = TASK_TEXT, end = Tokens.listPad, top = Tokens.sp4),
    style = Type.footnote,
    color = palette.fgMuted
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
                    mark == StepMark.Done -> palette.fgMuted
                    mark == StepMark.Now && t.state == "working" -> palette.fgMuted
                    mark == StepMark.Now -> palette.borderStrong
                    else -> palette.border
                }
                Box(
                    Modifier.fillMaxWidth().height(Tokens.sp2)
                        .background(color, RoundedCornerShape(Tokens.radiusPill))
                )
                Text(
                    FLOW_STEPS[i],
                    style = Type.label,
                    color = if (mark == StepMark.Now) palette.fg else palette.fgMuted
                )
            }
        }
    }
}

// How many helpers a task may use. It hands over a step, not the new number: two quick taps can come before the
// row is drawn again.
@Composable
internal fun HelpersRow(n: Int, meta: String?, onStep: (Int) -> Unit) = ListRow(
    "Helpers: $n",
    meta,
    trailing = {
        IconBtn("remove", "Fewer helpers", { onStep(-1) }, enabled = n > 0)
        IconBtn("add", "More helpers", { onStep(1) })
    }
)

// shared/build/build.ts: what a build may use without a number of yours.
const val BUILD_HELPERS = 1

fun stepHelpers(n: Int, step: Int) = (n + step).coerceAtLeast(0)
