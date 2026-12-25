package no.pradhan.agentview.nativeapp.codex.thread

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.openNew
import no.pradhan.agentview.nativeapp.chat.chats.rememberAskReady
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.jobs.NewRoutineSheet
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.LocalSheetPadded
import no.pradhan.agentview.nativeapp.ui.Markdown
import no.pradhan.agentview.nativeapp.ui.Panel
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.StateRing
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.noTaps
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import java.io.Serializable
import no.pradhan.agentview.nativeapp.codex.Row as HubRow

// What a button of a card opened over the thread, and for which row. Serializable so a rotation keeps it.
data class RowSheet(val press: RowPress, val key: String) : Serializable {
    private companion object {
        const val serialVersionUID = 1L
    }
}

// What the buttons of a job's or a routine's card do.
class RowCardDoes(
    private val ops: ThreadOps,
    private val say: (String, (() -> Unit)?) -> Unit,
    private val onRoutine: (HubRow) -> Unit,
    private val onSheet: (RowSheet) -> Unit
) {
    fun press(button: RowButton, row: HubRow, jobs: List<HubRow>) {
        when (button.press) {
            RowPress.Stop -> ops.stop(row)
            RowPress.Answer -> ops.answer(row, button.label)
            RowPress.Again -> ops.askAgain(row)
            RowPress.MakeTask -> ops.makeTask(row)?.let { task -> say("Task added") { ops.undoTask(row, task) } }
            RowPress.Start -> ops.start(row)
            RowPress.OpenRoutine -> routineOf(row, jobs)?.let(onRoutine)
            RowPress.Open, RowPress.Session, RowPress.Change -> onSheet(RowSheet(button.press, row.key))
        }
    }

    // Takes back a task Mordin closed.
    fun reopen(task: HubRow) = with(TaskActions(ops.store, say)) {
        if (task.status == "dismissed") restore(task) else reopen(task)
    }

    fun create(proposal: HubRow, routine: HubRow) {
        if (ops.startAs(proposal, routine)) say("Routine created") { ops.undoStart(proposal, routine) }
    }
}

@Composable
internal fun RowCardView(row: HubRow, st: CodexState, now: Long, does: RowCardDoes) {
    val card = remember(row, st.jobs, st.reached, now) { rowCard(row, st.jobs, st.reached, now) } ?: return
    val press = { b: RowButton -> does.press(b, row, st.jobs) }
    if (!card.say.isNullOrBlank()) Markdown(card.say, Modifier.padding(end = Tokens.sp12))
    Panel {
        CardHead(card, press)
        card.steps.forEach { Step(it) }
        // Another state has other buttons in the same place.
        if (card.buttons.isNotEmpty()) key(row.str("state")) { CardButtons(card.buttons, press) }
    }
}

@Composable
private fun CardHead(card: RowCard, onPress: (RowButton) -> Unit) =
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(card.title, style = Type.headline, color = av.fg)
            val color = when (card.tone) {
                LineTone.Plain -> av.fgMuted
                LineTone.Wait -> av.needsYou
                LineTone.Bad -> av.err
            }
            val live = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
            if (card.line.isNotEmpty()) Text(card.line, live, style = Type.meta, color = color)
        }
        if (card.aside != null) TextAction(card.aside.label) { onPress(card.aside) }
    }

@Composable
internal fun Step(step: StepLine) =
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Tokens.sp6)) {
        StateRing(step.ring, Modifier.padding(top = Tokens.sp2))
        Column(Modifier.weight(1f)) {
            Text(step.text, style = Type.body, color = av.fg)
            if (step.line != null) Text(step.line, style = Type.meta, color = av.fgMuted)
        }
    }

// A button that stands alone is filled only when it is what the card asks for.
private fun variantIn(buttons: List<RowButton>, i: Int) =
    if (buttons.size > 1 || buttons[i].press == RowPress.Session || buttons[i].press == RowPress.Answer) {
        variantOf(i, buttons.size)
    } else {
        ButtonVariant.Outlined
    }

@Composable
private fun CardButtons(buttons: List<RowButton>, onPress: (RowButton) -> Unit) =
    CompositionLocalProvider(LocalSheetPadded provides true) {
        val guard = Modifier.noTaps(!rememberAskReady())
        if (ownLines(buttons)) {
            Column(guard, verticalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
                buttons.forEachIndexed { i, b ->
                    Button(b.label, { onPress(b) }, variant = variantOf(i, buttons.size), fill = true)
                }
            }
        } else {
            ButtonRow(guard) {
                buttons.forEachIndexed { i, b ->
                    Button(b.label, { onPress(b) }, Modifier.weight(1f), variant = variantIn(buttons, i))
                }
            }
        }
    }

// The routine form filled in, a job's whole result, or a new session with what Mordin wrote for it.
@Composable
internal fun RowCardSheets(
    hub: Hub,
    st: CodexState,
    now: Long,
    sheet: RowSheet,
    does: RowCardDoes,
    onSheet: (RowSheet?) -> Unit,
    onOpen: (Opens) -> Unit
) {
    val row = st.thread.firstOrNull { it.key == sheet.key && !it.deleted } ?: return
    val close = { onSheet(null) }
    when (sheet.press) {
        RowPress.Change -> formOf(row)?.let { form ->
            NewRoutineSheet(hub, row.profile, form, { does.create(row, it) }, close)
        }
        RowPress.Session -> LaunchedEffect(Unit) {
            close()
            jobData(row).session?.let { s -> hub.openNew { s.prompt } }
        }
        else -> ResultSheet(row, st, now, { onSheet(sheet.copy(press = RowPress.Session)) }, close) {
            close()
            onOpen(it)
        }
    }
}

@Composable
private fun ResultSheet(
    row: HubRow,
    st: CodexState,
    now: Long,
    onSession: () -> Unit,
    onDismiss: () -> Unit,
    onOpen: (Opens) -> Unit
) {
    val job = row.str("kind") == JOB
    val answer = row.str("answer").orEmpty()
    val copy = rememberCopyText()
    val title = if (job) jobTitle(row) else row.text.orEmpty()
    Sheet(onDismiss, title, action = { IconBtn("copy", "Copy", { copy(answer, "Result") }) }) {
        Column(verticalArrangement = Arrangement.spacedBy(Tokens.sp8)) {
            Markdown(answer, reading = true)
            Sources(sourceRows(row, st, now), onOpen)
            if (job && jobData(row).session != null) Button(RowPress.Session.label, onSession, fill = true)
        }
    }
}
