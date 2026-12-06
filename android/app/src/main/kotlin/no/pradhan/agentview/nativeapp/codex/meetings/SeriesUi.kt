package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import no.pradhan.agentview.nativeapp.app.Hub
import no.pradhan.agentview.nativeapp.app.notesTemplatePicks
import no.pradhan.agentview.nativeapp.app.rememberNotesTemplate
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.weekdayDate
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.Group
import no.pradhan.agentview.nativeapp.ui.Hairline
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.SerifTitle
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.plural
import androidx.compose.foundation.layout.Row as LRow

// A recurring series: open actions across the occurrences, then the occurrences newest first.
@Composable
fun SeriesPage(hub: Hub, st: CodexState, key: String, now: Long, actions: TaskActions, onMeeting: (Row) -> Unit) {
    val readOnly = hub.readOnly
    val (profile, title) = remember(key) { parseSeriesKey(key) }
    val minute = now / 60_000
    val members = remember(st.meetings, key, minute) { seriesMeetings(st.meetings, profile, title, now) }
    val open = remember(members, st.items) { openAcrossSeries(st.items, members) }
    val next = remember(st.meetings, key, minute) { nextInSeries(st.meetings, profile, title, now) }
    val cadence = remember(members) { cadenceOf(members) }
    val people = remember(members) { seriesPeople(members) }
    val calendar = safeHref(next?.str("calendar_url") ?: members.firstOrNull()?.str("calendar_url"))
    val uri = LocalUriHandler.current
    var allOpen by rememberSaveable(key) { mutableStateOf(false) }
    var allOcc by rememberSaveable(key) { mutableStateOf(false) }
    LazyColumn(Modifier.fillMaxWidth()) {
        if (members.isEmpty()) {
            item {
                EmptyState(
                    "No meetings",
                    icon = "calendar",
                    small = false,
                    hue = av.cMeeting
                )
            }
            return@LazyColumn
        }
        item {
            Column(
                Modifier.padding(start = Tokens.listPad, end = Tokens.listPad, top = Tokens.sp8, bottom = Tokens.sp8),
                verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
            ) {
                LRow(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
                ) {
                    Text(meetingTitle(members[0]), Modifier.weight(1f), style = SerifTitle)
                    if (next != null) {
                        Button(
                            "Open next",
                            { onMeeting(next) },
                            variant = ButtonVariant.Filled,
                            size = ButtonSize.Sm
                        )
                    }
                    MoreButton { close ->
                        if (calendar != null) {
                            MenuItem("Open calendar", "calendar", {
                                close()
                                uri.openUri(calendar)
                            })
                        }
                        MenuItem("Notes template", "edit", {
                            close()
                            val pick = nextNotesTemplate(notesTemplateChips(members[0], hub.notesTemplatePicks()))
                            hub.rememberNotesTemplate(members[0], pick)
                            actions.say("Notes template: ${NOTES_TEMPLATES.getValue(pick).label}")
                        })
                    }
                }
                val meta = listOfNotNull(
                    cadence,
                    if (people.isNotEmpty()) plural(people.size, "person", "people") else null
                ).joinToString(" · ")
                if (meta.isNotEmpty()) Text(meta, style = Type.subheadline, color = av.fgMuted)
            }
        }
        item { SectionHeader("Open across the series") }
        if (open.isEmpty()) {
            item { EmptyState("Nothing open", icon = "check") }
        } else {
            item {
                Group {
                    (
                        if (allOpen) {
                            open
                        } else {
                            open.take(
                                5
                            )
                        }
                        ).forEachIndexed { i, (m, r) ->
                        if (i > 0) Hairline()
                        ActionLine(
                            r,
                            m,
                            now,
                            actions,
                            readOnly,
                            from = weekdayDate(m.startsAt!!)
                        )
                    }
                }
                if (!allOpen && open.size > 5) {
                    Button(
                        "Show all ${open.size}",
                        { allOpen = true },
                        Modifier.padding(start = Tokens.listPad),
                        variant = ButtonVariant.Plain,
                        size = ButtonSize.Sm
                    )
                }
            }
        }
        item { SectionHeader("Occurrences", members.size.toString()) }
        item {
            Group {
                (if (allOcc) members else members.take(5)).forEachIndexed { i, m ->
                    if (i > 0) Hairline()
                    val decisions = jsonList(m.str("decisions")).size
                    val left = open.count { it.first.key == m.key }
                    val meta = listOfNotNull(
                        if (decisions > 0) plural(decisions, "decision") else null,
                        if (left > 0) "$left open" else null
                    ).joinToString(", ")
                    ListRow(
                        "${weekdayDate(m.startsAt!!)}, ${clock(m.startsAt!!)}",
                        meta.ifEmpty { null },
                        muted = meetingState(m, now) == MState.Missing,
                        onClick = { onMeeting(m) }
                    )
                }
            }
            if (!allOcc && members.size > 5) {
                Button(
                    "Show all ${members.size}",
                    { allOcc = true },
                    Modifier.padding(start = Tokens.listPad),
                    variant = ButtonVariant.Plain,
                    size = ButtonSize.Sm
                )
            }
            Spacer(Modifier.padding(bottom = Tokens.sp16))
        }
    }
}
