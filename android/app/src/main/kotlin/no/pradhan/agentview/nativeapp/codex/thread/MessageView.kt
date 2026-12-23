package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.profileLabel
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.tasks.taskTitle
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.LocalRowFill
import no.pradhan.agentview.nativeapp.ui.Menu
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.StateRing
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import no.pradhan.agentview.nativeapp.codex.Row as HubRow

private const val BUBBLE_WIDTH = 0.85f
private const val BUBBLE_FILL = 0.05f
private val ROW_CARDS = listOf(JOB, ROUTINE, ROUTINE_RUN)

// What the thread's rows and buttons do. busy: a question runs, so no other is asked again meanwhile.
class ThreadDoes(
    val ops: ThreadOps,
    val busy: Boolean,
    val open: (Opens) -> Unit,
    val onTaskDone: (HubRow) -> Unit,
    val onChat: (HubRow) -> Unit,
    val onBrief: (Message) -> Unit,
    val cards: RowCardDoes
)

// all: work and personal are shown together, so an answer says which it was asked as.
@Composable
internal fun MessageView(m: Message, st: CodexState, now: Long, all: Boolean, does: ThreadDoes) = Column(
    Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
) {
    if (m.opensDay) WhenLine(dayLine(m.at, now))
    when {
        m.briefs.isNotEmpty() -> {
            Greeting(m, does.onBrief)
            ClosedView(remember(m.briefs, st.items) { closedTasks(m.briefs, st.items) }, does)
        }
        m.task != null -> AddedTask(m, m.task, now, does)
        m.row.str("kind") in ROW_CARDS -> {
            if (m.row.str("kind") != ROUTINE_RUN) Asked(m.row.text.orEmpty())
            RowCardView(m.row, st, now, does.cards)
            if (all) Text(profileLabel(m.row.profile), style = Type.meta, color = av.fgMuted)
        }
        else -> {
            Asked(m.row.text.orEmpty())
            ReplyView(m.row, st, now, all, does)
        }
    }
}

// How a day with a morning brief opens.
@Composable
private fun ColumnScope.Greeting(m: Message, onBrief: (Message) -> Unit) {
    SayText(remember(m.briefs) { greeting(m.briefs) })
    val line = remember(m.briefs) { briefLine(m.briefs) }
    RowBox { ItemRow("Morning brief", { onBrief(m) }, RowLead.Icon("book"), line = line, trailing = { Leads() }) }
}

// A tap opens the proof, or the task when it has no link.
@Composable
private fun ClosedView(closed: List<ClosedTask>, does: ThreadDoes) {
    if (closed.isEmpty()) return
    SayText(closedSentence(closed.size))
    RowBox {
        Text(
            BriefPart.Closed.title,
            Modifier.padding(horizontal = Tokens.listPad).padding(top = Tokens.sp8),
            style = Type.headline,
            color = av.fg
        )
        closed.forEach { c ->
            ItemRow(
                taskTitle(c.row),
                { does.open(c.url?.let(Opens::Link) ?: Opens.Task(c.row)) },
                RowLead.Ring(RingState.Done),
                line = c.proof,
                trailing = { TextAction("Undo") { does.cards.reopen(c.row) } }
            )
        }
    }
}

@Composable
private fun Leads() = AvIcon("chevron-right", null, Tokens.iconSm, tint = av.fgMuted)

@Composable
private fun Asked(text: String) =
    BoxWithConstraints(Modifier.fillMaxWidth().padding(top = Tokens.sp4), contentAlignment = Alignment.CenterEnd) {
        Text(
            text,
            Modifier.widthIn(max = maxWidth * BUBBLE_WIDTH).clip(RoundedCornerShape(Tokens.radiusLg))
                .background(av.fg.copy(alpha = BUBBLE_FILL)).padding(horizontal = Tokens.sp8, vertical = Tokens.sp6),
            style = Type.body,
            color = av.fg
        )
    }

@Composable
private fun ColumnScope.ReplyView(row: HubRow, st: CodexState, now: Long, all: Boolean, does: ThreadDoes) {
    val again = { does.ops.askAgain(row) }.takeUnless { does.busy }
    when (val reply = replyOf(row, st.reached, now)) {
        is Reply.Working -> Working(reply.step)
        Reply.NotSent -> Text(
            NOT_SENT,
            Modifier.align(Alignment.End).offset(y = -Tokens.sp2),
            style = Type.meta,
            color = av.err
        )
        is Reply.Answer -> {
            Answer(reply.text) { does.onChat(row) }
            Sources(sourceRows(row, st, now), does.open)
        }
        is Reply.Failed -> NoAnswer(reply.why, failed = true, again)
        Reply.Stopped -> NoAnswer("Stopped", failed = false, again)
    }
    if (all && isSettled(row)) Text(profileLabel(row.profile), style = Type.meta, color = av.fgMuted)
}

@Composable
private fun Working(step: String) = Row(
    Modifier.semantics { liveRegion = LiveRegionMode.Polite },
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
    verticalAlignment = Alignment.CenterVertically
) {
    StateRing(RingState.Working)
    Text(step, style = Type.body, color = av.fgMuted)
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Answer(text: String, onChat: () -> Unit) = Box {
    var menu by remember { mutableStateOf(false) }
    val haptic = LocalHapticFeedback.current
    val copy = rememberCopyText()
    Text(
        text,
        Modifier.fillMaxWidth().combinedClickable(onLongClickLabel = "More", onLongClick = {
            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
            menu = true
        }, onClick = {}).padding(end = Tokens.sp12),
        style = Type.body,
        color = av.fg
    )
    Menu(menu, { menu = false }) {
        MenuItem("Copy", "copy", {
            menu = false
            copy(text, "Answer")
        })
        MenuItem("Open as chat", "comment-discussion", {
            menu = false
            onChat()
        })
    }
}

@Composable
private fun NoAnswer(why: String, failed: Boolean, onAgain: (() -> Unit)?) = Row(
    Modifier.fillMaxWidth(),
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp6),
    verticalAlignment = Alignment.CenterVertically
) {
    Text(why, Modifier.weight(1f), style = Type.meta, color = if (failed) av.err else av.fgMuted)
    if (onAgain != null) Button("Try again", onAgain, size = ButtonSize.Sm)
}

@Composable
private fun RowBox(content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(Tokens.radiusLg)
    CompositionLocalProvider(LocalRowFill provides av.groupCard) {
        Column(
            Modifier.fillMaxWidth().clip(shape).background(av.groupCard).border(Tokens.hairline, av.border, shape),
            content = content
        )
    }
}

@Composable
internal fun Sources(rows: List<SourceRow>, onOpen: (Opens) -> Unit) {
    if (rows.isEmpty()) return
    RowBox {
        rows.forEach { s ->
            ItemRow(s.title, { onOpen(s.opens) }, RowLead.Icon(s.icon), line = s.line, trailing = { Leads() })
        }
    }
}

@Composable
private fun AddedTask(m: Message, task: HubRow, now: Long, does: ThreadDoes) = RowBox {
    val done = task.status == "done"
    ItemRow(
        shownTitle(task),
        { does.open(Opens.Task(task)) },
        RowLead.Ring(if (done) RingState.Done else RingState.Task),
        line = taskLine(task, now),
        onRing = { does.onTaskDone(task) }.takeIf { task.status == "open" },
        trailing = { if (canUndo(m, now)) TextAction("Undo") { does.ops.undo(m) } }
    )
}

@Composable
internal fun TextAction(label: String, onClick: () -> Unit) = Text(
    label,
    Modifier.clickable(role = Role.Button, onClick = onClick).heightIn(min = Tokens.touch).wrapContentHeight()
        .padding(start = Tokens.sp8),
    style = Type.callout,
    color = av.fg
)
