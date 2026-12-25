package no.pradhan.agentview.nativeapp.chat.buildpage.task

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.chat.buildpage.Body
import no.pradhan.agentview.nativeapp.chat.buildpage.BuildPage
import no.pradhan.agentview.nativeapp.chat.buildpage.Mark
import no.pradhan.agentview.nativeapp.chat.buildpage.PageText
import no.pradhan.agentview.nativeapp.chat.buildpage.WorkLine
import no.pradhan.agentview.nativeapp.chat.buildpage.WorkMark
import no.pradhan.agentview.nativeapp.chat.buildpage.subtaskId
import no.pradhan.agentview.nativeapp.net.Subtask
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The subtasks on the page of a task, planned or built, by name. One opens what is to be done. One agent builds them in
// this order. working: it runs, so the first one that is not done is in progress.
@Composable
internal fun Subtasks(page: BuildPage, task: Int, all: List<Subtask>, working: Boolean = false) = Column {
    if (all.isEmpty()) return@Column
    SectionHeader("Subtasks")
    val now = if (working) all.indexOfFirst { !it.done } else -1
    all.forEachIndexed { i, s ->
        val mark = if (s.done) Mark.Done else if (i == now) Mark.Working else Mark.Waiting
        WorkLine(s.name, null, { page.open(Body.Subtask, subtaskId(task, i)) }) { WorkMark(mark, it) }
    }
}

// The page of a subtask: its name and what is to be done.
@Composable
internal fun SubtaskBody(subtask: Subtask, modifier: Modifier = Modifier) =
    Column(modifier.verticalScroll(rememberScrollState()).padding(bottom = Tokens.sp12)) {
        PageText(subtask.name, Type.title, av.fgStrong)
        Markdown(subtask.what, Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp2))
    }
