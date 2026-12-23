package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.notesTemplatePicks
import no.pradhan.agentview.nativeapp.app.hub.rememberNotesTemplate
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.clock
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.codex.weekdayDate
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FactRow
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.itemGroup
import no.pradhan.agentview.nativeapp.ui.plural

private const val OPEN = "open"
private const val HELD = "held"

// What the series page shows of its meetings.
private class Series(st: CodexState, key: String, now: Long) {
    private val parts = parseSeriesKey(key)
    val members = seriesMeetings(st.meetings, parts.first, parts.second, now)
    val open = openAcrossSeries(st.items, members)
    val next = nextInSeries(st.meetings, parts.first, parts.second, now)
    val title = members.firstOrNull()?.let(::meetingTitle) ?: "Series"
    val calendar = safeHref(next?.str("calendar_url") ?: members.firstOrNull()?.str("calendar_url"))

    val line = listOfNotNull(
        cadenceOf(members),
        seriesPeople(members).size.takeIf { it > 0 }?.let { plural(it, "person", "people") }
    ).joinToString(" · ")

    // What a held meeting decided and left open: "2 decisions, 1 open".
    fun left(m: Row): String? {
        val decisions = jsonList(m.str("decisions")).size
        val undone = open.count { it.first.key == m.key }
        return listOfNotNull(
            if (decisions > 0) plural(decisions, "decision") else null,
            if (undone > 0) "$undone open" else null
        ).joinToString(", ").ifEmpty { null }
    }
}

// A series of meetings: the way to the next one, what is still open from all of them, and the ones that were held.
// context makes what an action's row needs for the meeting it is from.
@Composable
internal fun SeriesPage(
    hub: Hub,
    st: CodexState,
    key: String,
    now: Long,
    to: MeetingMoves,
    context: (Row) -> MeetingCtx
) {
    val s = remember(st.meetings, st.items, key, now / MINUTE_MS) { Series(st, key, now) }
    var opened by rememberSaveable(key) { mutableStateOf(emptyList<String>()) }
    Column(Modifier.fillMaxSize()) {
        PageHeader(s.title, to.back) {
            val uri = LocalUriHandler.current
            s.calendar?.let { url -> IconBtn("calendar", "Open calendar", { uri.openUri(url) }) }
        }
        if (s.members.isEmpty()) return EmptyState("No meetings", small = false)
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
            if (s.line.isNotEmpty()) item(key = "line") { HeadLine(s.line) }
            s.next?.let { m ->
                item(key = "next") {
                    ButtonRow(Modifier.padding(top = Tokens.sp4)) {
                        Button("Open next", { to.meeting(m) }, Modifier.weight(1f), variant = ButtonVariant.Filled)
                    }
                }
            }
            itemGroup("Still open", s.open, { "action:${it.second.key}" }, OPEN in opened, { opened += OPEN }) {
                ActionRow(it.second, context(it.first), from = weekdayDate(it.first.startsAt!!))
            }
            itemGroup("Meetings", s.members, { it.key }, HELD in opened, { opened += HELD }, start = Tokens.listPad) {
                HeldRow(it, s.left(it)) { to.meeting(it) }
            }
            item(key = "template") { TemplateFact(hub, s.members[0]) }
        }
    }
}

// The muted line under the header of a series or a person.
@Composable
internal fun HeadLine(text: String) =
    Text(text, Modifier.padding(horizontal = Tokens.listPad), style = Type.subheadline, color = av.fgMuted)

@Composable
private fun HeldRow(m: Row, left: String?, onOpen: () -> Unit) {
    val at = m.startsAt!!
    ItemRow("${weekdayDate(at)}, ${clock(at)}", onOpen, RowLead.None, line = left)
}

// The headings that notes of the series start with. A tap takes the next set.
@Composable
private fun TemplateFact(hub: Hub, m: Row) {
    var pick by remember(m.key) {
        mutableStateOf(notesTemplateChips(m, hub.notesTemplatePicks()).firstOrNull { it.selected }?.key)
    }
    FactRow(
        "Notes template",
        pick?.let { NOTES_TEMPLATES.getValue(it).label } ?: "None",
        Modifier.padding(top = Tokens.sp8),
        onClick = {
            val next = nextNotesTemplate(notesTemplateChips(m, hub.notesTemplatePicks()))
            hub.rememberNotesTemplate(m, next)
            pick = next
        }
    )
}
