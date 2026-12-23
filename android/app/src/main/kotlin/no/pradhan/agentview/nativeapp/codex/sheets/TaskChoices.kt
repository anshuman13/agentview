package no.pradhan.agentview.nativeapp.codex.sheets

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalUriHandler
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.daysFrom
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.nineToday
import no.pradhan.agentview.nativeapp.codex.overview.freeTimes
import no.pradhan.agentview.nativeapp.codex.repeatChoices
import no.pradhan.agentview.nativeapp.codex.shownTitle
import no.pradhan.agentview.nativeapp.codex.snoozeChoices
import no.pradhan.agentview.nativeapp.codex.snoozeWhen
import no.pradhan.agentview.nativeapp.codex.tasks.cadenceLine
import no.pradhan.agentview.nativeapp.codex.tasks.cadenceOf
import no.pradhan.agentview.nativeapp.codex.tasks.estimateOf
import no.pradhan.agentview.nativeapp.codex.tasks.minutesText
import no.pradhan.agentview.nativeapp.codex.tasks.moveRule
import no.pradhan.agentview.nativeapp.codex.tasks.relatedSlackTitle
import no.pradhan.agentview.nativeapp.codex.tasks.relatedTitle
import no.pradhan.agentview.nativeapp.codex.tasks.withEstimate
import no.pradhan.agentview.nativeapp.codex.withRule
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av

// The sheets a task's page opens: one list of choices each.

internal enum class TaskChoice { When, Later, Repeat, Estimate, Related }

@Composable
internal fun TaskChoices(
    choice: TaskChoice,
    c: TaskCtx,
    m: TaskMoves,
    meetings: List<Row>,
    onMeeting: (Row) -> Unit,
    onDismiss: () -> Unit
) = when (choice) {
    TaskChoice.When -> WhenSheet("When", c, meetings, { setDue(c, m, it) }, onDismiss)
    TaskChoice.Later -> WhenSheet("Later", c, meetings, { putOff(c, m, it) }, onDismiss)
    TaskChoice.Repeat -> RepeatSheet(c, onDismiss)
    TaskChoice.Estimate -> EstimateSheet(c, onDismiss)
    TaskChoice.Related -> RelatedSheet(m, onMeeting, onDismiss)
}

class WhenChoice(val label: String, val at: Long)

// The choices of When and of Later, which are the same list: the gaps between today's meetings, then the set times.
// Tonight is out from 19:00, Tomorrow when a work task would skip the weekend, and so is a second name for one time.
fun whenChoices(meetings: List<Row>, profile: String, now: Long): List<WhenChoice> {
    val free = freeTimes(meetings, profile, now).map { (label, at) -> WhenChoice(label, at) }
    val set = snoozeChoices(now).map { WhenChoice(it.label, it.at(now, profile)) }
    return (free + set).filter { it.label != "Tomorrow" || daysFrom(it.at, now) == 1L }.distinctBy { it.at }
}

// The due time stays on the page, and moves the rule of a task that repeats with it.
private fun setDue(c: TaskCtx, m: TaskMoves, at: Long?) {
    if (at == c.row.at) return
    c.draft.save()
    val r = m.latest()
    if (r.status == "suggested" && at != null) {
        c.actions.later(r, at)
        return
    }
    c.actions.due(r, at, moveRule(r.text, c.row.at, at, c.now))
    c.draft.text.rewritten { moveRule(it, c.row.at, at, c.now) ?: it }
}

// Later is done with the task for now, so its page closes.
private fun putOff(c: TaskCtx, m: TaskMoves, at: Long?) {
    m.onClose()
    if (at == null) c.actions.due(m.latest(), null) else c.actions.later(m.latest(), at)
}

@Composable
private fun WhenSheet(
    title: String,
    c: TaskCtx,
    meetings: List<Row>,
    onPick: (Long?) -> Unit,
    onDismiss: () -> Unit
) {
    var dates by remember { mutableStateOf(false) }
    if (dates) {
        // The date sheet gives no time for today, because a new task needs none; here it is today's date.
        val pick = { p: DuePick? -> onPick(p?.let { it.at ?: nineToday(c.now) }) }
        DateSheet(DuePick(c.row.at), c.now, cadence = false, pick, onDismiss)
        return
    }
    val choices = remember(meetings, c.row.profile, c.now / MINUTE_MS) {
        whenChoices(meetings, c.row.profile, c.now)
    }
    Sheet(onDismiss, title, padded = false) {
        choices.forEach { w ->
            ListRow(
                w.label,
                trailing = { Text(snoozeWhen(w.label, w.at, c.now), style = Type.body, color = av.fgMuted) },
                onClick = {
                    onDismiss()
                    onPick(w.at)
                }
            )
        }
        ListRow("Pick a date", onClick = { dates = true })
        if (c.row.at != null) {
            ListRow("No date", onClick = {
                onDismiss()
                onPick(null)
            })
        }
    }
}

// The text carries the repeat rule, so a pick rewrites its first line.
@Composable
private fun RepeatSheet(c: TaskCtx, onDismiss: () -> Unit) {
    val text = c.draft.text
    val at = c.row.at
    val cadence = cadenceOf(text.typed, at, c.now)
    Sheet(onDismiss, "Repeat", padded = false) {
        repeatChoices(at).forEach { (key, label) ->
            ChoiceRow(label, checked = key == cadence) {
                onDismiss()
                val rule = if (key == "never") null else cadenceLine(key, at, c.now)
                if (key != cadence) text.type(withRule(text.typed, rule))
            }
        }
    }
}

private val ESTIMATES = listOf("~15m", "~30m", "~1h", "~2h", "~4h").mapNotNull(::estimateOf)

@Composable
private fun EstimateSheet(c: TaskCtx, onDismiss: () -> Unit) {
    val title = c.draft.title
    val set = estimateOf(title.typed)
    Sheet(onDismiss, "Estimate", padded = false) {
        (listOf(null) + (ESTIMATES + listOfNotNull(set)).distinct().sorted()).forEach { n ->
            ChoiceRow(n?.let(::minutesText) ?: "None", checked = n == set) {
                onDismiss()
                if (n != set) title.type(withEstimate(title.typed.ifBlank { shownTitle(c.row) }, n))
            }
        }
    }
}

@Composable
private fun RelatedSheet(m: TaskMoves, onMeeting: (Row) -> Unit, onDismiss: () -> Unit) {
    val uri = LocalUriHandler.current
    Sheet(onDismiss, "Related", padded = false) {
        m.related.forEach { r ->
            if (r.table == "meetings") {
                ListRow(relatedTitle(r), r.startsAt?.let(::dayLabel), onClick = {
                    m.onClose()
                    onMeeting(r)
                })
            } else {
                ListRow(relatedSlackTitle(r), "Slack", onClick = safeHref(r.sourceUrl)?.let { h -> { uri.openUri(h) } })
            }
        }
    }
}
