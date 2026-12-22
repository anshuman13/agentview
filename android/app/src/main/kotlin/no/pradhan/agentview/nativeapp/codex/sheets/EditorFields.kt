package no.pradhan.agentview.nativeapp.codex.sheets

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalUriHandler
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.SNOOZES
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.dayLabel
import no.pradhan.agentview.nativeapp.codex.dueLabel
import no.pradhan.agentview.nativeapp.codex.firstName
import no.pradhan.agentview.nativeapp.codex.isLate
import no.pradhan.agentview.nativeapp.codex.meetings.safeHref
import no.pradhan.agentview.nativeapp.codex.overview.freeTimes
import no.pradhan.agentview.nativeapp.codex.repeatChoices
import no.pradhan.agentview.nativeapp.codex.snoozeWhen
import no.pradhan.agentview.nativeapp.codex.tasks.cadenceLine
import no.pradhan.agentview.nativeapp.codex.tasks.cadenceOf
import no.pradhan.agentview.nativeapp.codex.tasks.relatedSlackTitle
import no.pradhan.agentview.nativeapp.codex.tasks.relatedTitle
import no.pradhan.agentview.nativeapp.codex.tasks.relatedToTask
import no.pradhan.agentview.nativeapp.codex.tasks.skipTarget
import no.pradhan.agentview.nativeapp.codex.unrollFor
import no.pradhan.agentview.nativeapp.codex.whenText
import no.pradhan.agentview.nativeapp.codex.withRule
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Chip
import no.pradhan.agentview.nativeapp.ui.FieldLabel
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.Tokens

// The field sections of the task editor sheet (EditorSheet in CodexSheets.kt); the logic they show lives in
// CodexLogic.kt.

@Composable
internal fun RelatedSection(items: List<Row>, meetings: List<Row>, row: Row, now: Long, onMeeting: (Row) -> Unit) {
    val uri = LocalUriHandler.current
    val related = remember(items, meetings, row.key, row.title, row.text, row.people, now / MINUTE_MS) {
        relatedToTask(items, meetings, row, now)
    }
    if (related.isNotEmpty()) {
        Column {
            SectionHeader("Related", "${related.size}")
            Group {
                related.forEachIndexed { i, r ->
                    if (i > 0) Hairline()
                    if (r.table == "meetings") {
                        ListRow(relatedTitle(r), r.startsAt?.let(::dayLabel), leading = {
                            AvIcon("record")
                        }, onClick = { onMeeting(r) })
                    } else {
                        ListRow(relatedSlackTitle(r), "Slack", leading = {
                            AvIcon("comment-discussion")
                        }, onClick = safeHref(r.sourceUrl)?.let { h -> { uri.openUri(h) } })
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DueField(row: Row, now: Long, readOnly: Boolean, actions: TaskActions, onPick: () -> Unit) {
    FieldLabel("Due")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        val late = isLate(row, now)
        Chip(
            dueLabel(row.at, now),
            onPick,
            icon = if (late) "warning" else "calendar",
            on = row.at != null,
            late = late,
            quiet = row.at == null
        )
        if (row.at != null) Chip("Clear", { actions.due(row, null) })
        val skipAt = if (row.status == "open" && row.at != null && !readOnly) skipTarget(row, now) else null
        if (skipAt != null) {
            Chip("Skip · ${whenText(skipAt, now, true)}", {
                actions.change(
                    row,
                    mapOf("at" to skipAt) + unrollFor(skipAt, now),
                    "Skipped · next ${whenText(skipAt, now)}"
                )
            })
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun SnoozeField(row: Row, meetings: List<Row>, now: Long, actions: TaskActions) {
    FieldLabel("Snooze")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        val free = remember(meetings, row.profile, now / MINUTE_MS) { freeTimes(meetings, row.profile, now) }
        free.forEach { (label, at) -> Chip("$label · ${snoozeWhen(label, at, now)}", { actions.snooze(row, at) }) }
        SNOOZES.forEach { s ->
            val at = s.at(now, row.profile)
            Chip("${s.label} · ${snoozeWhen(s.label, at, now)}", { actions.snooze(row, at) })
        }
    }
}

// The notes carry the repeat rule, so a pick rewrites the sheet's notes.
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun RepeatField(row: Row, text: String, now: Long, onText: (String) -> Unit) {
    FieldLabel("Repeat")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)) {
        val cadence = cadenceOf(text, row.at, now)
        repeatChoices(row.at).forEach { (c, label) ->
            Chip(label, {
                if (c != cadence) onText(withRule(text, if (c == "never") null else cadenceLine(c, row.at, now)))
            }, on = c == cadence)
        }
        if (cadence == "custom") Chip("Custom", null, on = true)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun RaiseField(raiseWith: List<String>, onRaise: (String) -> Unit) {
    FieldLabel("Raise next time")
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
        verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
    ) {
        raiseWith.forEach { p -> Chip("Raise with ${firstName(p)}", { onRaise(p) }) }
    }
}
