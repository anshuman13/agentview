package no.pradhan.agentview.nativeapp.codex.tasks

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import io.github.anshuman13.tilework.Banner
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonRow
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.ButtonsAcross
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.PageTitle
import io.github.anshuman13.tilework.Panel
import io.github.anshuman13.tilework.Rest
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.Sheet
import io.github.anshuman13.tilework.Status
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.RowPick
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.TaskRowView
import no.pradhan.agentview.nativeapp.codex.togglePick
import no.pradhan.agentview.nativeapp.ui.AskCard
import no.pradhan.agentview.nativeapp.codex.Row as TaskRow

// The question about a task that kept sliding, on top of Tasks, and the page where many are answered at once. What is
// asked and what each answer says is in OldTasks.kt; the thread asks the same.

const val GO_THROUGH_THEM = "Go through them"

@Composable
internal fun OldOnTop(ask: OldAsk, now: Long, actions: TaskActions, through: () -> Unit) {
    val around = Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)
    when (ask) {
        is OldAsk.One -> AskCard(taskTitle(ask.row), around) {
            Text(oldQuestion(ask.row, now), style = Type.body, color = palette.fg)
            // The next question comes up under the finger that answered the last one.
            Rest(ask.row.key) { AskButtons(ask.row, now, actions) }
        }
        is OldAsk.Many -> Panel(around) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tokens.sp6), Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(manyTitle(ask), style = Type.headline, color = palette.fg)
                    Text(manyLine(ask, now), style = Type.meta, color = palette.fgMuted)
                }
                Button(GO_THROUGH_THEM, through, size = ButtonSize.Sm)
            }
        }
    }
}

@Composable
private fun AskButtons(row: TaskRow, now: Long, actions: TaskActions) {
    var days by remember(row.key) { mutableStateOf(false) }
    val answer = { a: OldAnswer ->
        val failed = actions.answerOld(listOf(row), a) { answerSaid(a, it, now) }
        if (failed.isNotEmpty()) actions.say(notSaved(listOf(taskTitle(row))))
    }
    ButtonsAcross {
        Button("Drop it", { answer(OldAnswer.Drop) }, size = ButtonSize.Slim)
        Button("Another day", { days = true }, size = ButtonSize.Slim)
        Button("Do it today", { answer(OldAnswer.Today) }, size = ButtonSize.Slim)
    }
    if (days) DaySheet({ days = false }) { answer(OldAnswer.Another(it)) }
}

// The longer label gets more of the row.
private const val WIDE = 1.3f

@Composable
internal fun DaySheet(onDismiss: () -> Unit, onPick: (Shift) -> Unit) = Sheet(onDismiss, "Which day?", padded = false) {
    OTHER_DAYS.forEach { day ->
        ListRow(day.label, onClick = {
            onDismiss()
            onPick(day)
        })
    }
}

// What became of the last answer on the page: what is said when nothing waits any more, and what could not be saved.
private class Told {
    var over by mutableStateOf<String?>(null)
    private var failed by mutableStateOf<Pair<OldAnswer, Set<String>>?>(null)

    // Remembers what could not be saved, and gives the ticks to keep.
    fun keep(a: OldAnswer, rows: List<TaskRow>): Set<String>? {
        val keys = rows.mapTo(HashSet()) { it.key }.ifEmpty { null }
        failed = keys?.let { a to it }
        return keys
    }

    fun left(waiting: List<TaskRow>) = waiting.filter { it.key in failed?.second.orEmpty() }

    fun again(answer: (OldAnswer) -> Unit) = failed?.let { (a, _) -> answer(a) }
}

// All that wait, to tick some and answer them together.
@Composable
internal fun OldTasksPage(
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    picks: TaskPicks,
    links: TaskLinks
) {
    var month by rememberSaveable { mutableStateOf<Long?>(null) }
    val told = remember { Told() }
    val waiting = remember(st.items, profile) { oldTasks(st.items, profile) }
    val page = remember(waiting, month, now / MINUTE_MS) { taskPage(waiting, null, TaskView.Old(month), now) }
    val chosen = waiting.filter { picks.keys?.contains(it.key) == true }
    val left = told.left(waiting)
    // What could not be saved stays ticked and has Retry, so the answers wait until the ticks change.
    val picking = chosen.isNotEmpty() && chosen != left
    val answer = { a: OldAnswer, rows: List<TaskRow> ->
        val failed = actions.answerOld(rows, a) {
            told.over = allAnswered(a, it, now)
            answerSaid(a, it, now)
        }
        picks.set(told.keep(a, failed))
    }
    Column(Modifier.fillMaxSize()) {
        val back = { if (month == null) links.back() else month = null }
        OldHeader(if (picking) chosen.size else 0, { picks.set(null) }, back)
        if (waiting.isEmpty()) {
            PageTitle(WAITING)
            return@Column AllAnswered(told.over ?: WENT_THROUGH) { links.go(TaskView.First) }
        }
        LazyColumn(Modifier.weight(1f)) {
            item(key = "title") { PageTitle(WAITING) }
            item(key = "head") {
                OldHead(left, { told.again { answer(it, left) } }, month == null, chosen.size == waiting.size) { all ->
                    picks.set(waiting.mapTo(HashSet()) { it.key }.takeIf { all })
                }
            }
            oldRows(page, now, actions, picks) { month = (it as? TaskView.Old)?.month }
        }
        if (picking) {
            AnswerRow(chosen.size, { countToday(st.items, profile, now) }) { answer(it, chosen) }
        }
    }
}

private fun LazyListScope.oldRows(
    page: TaskPageOf,
    now: Long,
    actions: TaskActions,
    picks: TaskPicks,
    go: (TaskView) -> Unit
) {
    page.parts.forEach { part ->
        if (part.label.isNotEmpty()) item(key = "month") { SectionHeader(part.label) }
        items(part.rows, key = { it.key }) { r ->
            val pick = RowPick(true, r.key in picks.keys.orEmpty()) { picks.set(togglePick(picks.keys, r.key)) }
            TaskRowView(r, now, actions, End.First, pick, lined = true, onOpen = pick.toggle)
        }
        part.leads?.let { item(key = "rest") { LeadRow(it, go) } }
    }
    items(page.folds, key = { it.label }) { LeadRow(it, go) }
}

@Composable
private fun OldHeader(n: Int, clear: () -> Unit, back: () -> Unit) {
    if (n == 0) return PageHeader("", onBack = back)
    Row(Modifier.fillMaxWidth().padding(Tokens.sp2), verticalAlignment = Alignment.CenterVertically) {
        IconBtn("close", "Exit selection", clear)
        Text("$n selected", style = Type.headline, color = palette.fg)
    }
}

// What could not be saved, else what the page is for.
@Composable
private fun OldHead(left: List<TaskRow>, retry: () -> Unit, first: Boolean, all: Boolean, tick: (Boolean) -> Unit) =
    if (left.isNotEmpty()) {
        Banner(
            notSaved(left.map(::taskTitle)),
            Modifier.padding(Tokens.listPad),
            status = Status.Neutral,
            action = "Retry",
            onAction = retry
        )
    } else {
        Intro(first, all, tick)
    }

@Composable
private fun Intro(first: Boolean, all: Boolean, tick: (Boolean) -> Unit) = Column(
    Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    Arrangement.spacedBy(Tokens.sp4)
) {
    if (first) Text(OLD_INTRO, style = Type.body, color = palette.fgMuted)
    Button(if (all) "Take off all ticks" else "Tick all", { tick(!all) }, size = ButtonSize.Sm)
}

@Composable
private fun AllAnswered(over: String, today: () -> Unit) = Column(
    Modifier.padding(Tokens.listPad),
    Arrangement.spacedBy(Tokens.sp6)
) {
    Text(over, style = Type.body, color = palette.fg)
    Button("Go to today", today)
}

// today counts what today has already, for the question before many go there.
@Composable
private fun AnswerRow(n: Int, today: () -> Int, answer: (OldAnswer) -> Unit) = Box {
    var days by remember { mutableStateOf(false) }
    var again by remember { mutableStateOf(false) }
    ButtonsAcross(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6)) {
        Button("Another day", { days = true })
        Button("Drop", { answer(OldAnswer.Drop) })
        Button(
            "Do today",
            { if (asksAgain(OldAnswer.Today, n)) again = true else answer(OldAnswer.Today) },
            variant = ButtonVariant.Filled
        )
    }
    if (days) DaySheet({ days = false }) { answer(OldAnswer.Another(it)) }
    if (again) {
        val close = { again = false }
        Sheet(close, "Put $n tasks on today?") {
            Text(againWords(remember { today() }), style = Type.body, color = palette.fg)
            ButtonRow(Modifier.padding(vertical = Tokens.sp6)) {
                Button("Cancel", close, Modifier.weight(1f))
                Button("Put $n on today", {
                    close()
                    answer(OldAnswer.Today)
                }, Modifier.weight(WIDE), ButtonVariant.Filled)
            }
        }
    }
}
