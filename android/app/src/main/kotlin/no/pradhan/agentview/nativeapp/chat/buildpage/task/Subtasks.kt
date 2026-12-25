package no.pradhan.agentview.nativeapp.chat.buildpage.task

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.chat.buildpage.Mark
import no.pradhan.agentview.nativeapp.chat.buildpage.WorkMark
import no.pradhan.agentview.nativeapp.net.Subtask
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The subtasks on the page of a task, planned or built. One agent builds them in this order. working: it runs, so the
// first one that is not done is in progress.
@Composable
internal fun Subtasks(all: List<Subtask>, working: Boolean = false) = Column {
    if (all.isEmpty()) return@Column
    SectionHeader("Subtasks")
    val now = if (working) all.indexOfFirst { !it.done } else -1
    all.forEachIndexed { i, s ->
        Row(
            Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
            horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)
        ) {
            WorkMark(if (s.done) Mark.Done else if (i == now) Mark.Working else Mark.Waiting)
            Column(Modifier.weight(1f)) {
                Text(s.name, style = Type.body, color = av.fgStrong)
                Markdown(s.what, muted = true)
            }
        }
    }
}
