package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonSize
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.Panel
import io.github.anshuman13.tilework.SearchField
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.readNow
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.bolded
import no.pradhan.agentview.nativeapp.codex.meetingTitle
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.RowLead

// The Decisions pages: the five meetings that decided something last, all decisions by month with a search, and a
// decision that was changed later.

@Composable
private fun NoDecisions() = EmptyState("No decisions yet", hint = "Decisions from your meeting summaries appear here")

@Composable
internal fun LatestDecisions(p: FindPage) {
    val held = remember(p.meetings, p.minute) { heldMeetings(p.meetings, p.now) }
    val log = remember(held) { loggedDecisions(held) }
    val first = remember(log) { log.filter { it.at == 0 }.associateBy { it.meeting.key } }
    val lines = remember(held, p.minute) { latestLines(held, p.now) }
    // The meetings whose summary is made again.
    var again by remember { mutableStateOf(emptySet<String>()) }
    val retry = { m: Row ->
        again += m.key
        p.hub.readNow(m) { again -= m.key }
    }
    TitledPage("Decisions", "What was decided last, one line for each meeting.", p.links.pop) {
        items(lines, key = { it.meeting.key }) { l ->
            val d = first[l.meeting.key]
            when {
                l.made == Made.Decided -> if (d != null) DecisionRow(d, p.now, p.links)
                l.made == Made.Waiting || l.meeting.key in again -> UnmadeRow(l.meeting, p, null)
                else -> UnmadeRow(l.meeting, p) { retry(l.meeting) }
            }
        }
        if (log.isEmpty() && lines.isEmpty()) item(key = "none") { NoDecisions() }
        if (log.isNotEmpty()) {
            item(
                key = "all"
            ) { MoreRow("All decisions", { p.links.push(ALL_DECISIONS) }, icon = "chevron-right") }
        }
    }
}

// A meeting whose summary is on its way, or could not be made, which onRetry asks for once more.
@Composable
private fun UnmadeRow(m: Row, p: FindPage, onRetry: (() -> Unit)?) = ItemRow(
    meetingTitle(m),
    { p.links.meeting(m) },
    if (onRetry == null) RowLead.Icon("history") else RowLead.Icon("error", fault = true),
    line = if (onRetry == null) "The summary is not ready yet" else "The summary could not be made",
    time = m.startsAt?.let { shortDay(it, p.now) }.takeIf { onRetry == null },
    lined = true,
    trailing = onRetry?.takeUnless { p.hub.readOnly }?.let { run ->
        {
            Button("Retry", run, variant = ButtonVariant.Raised, size = ButtonSize.Sm)
        }
    }
)

// named has the meeting under the decision, marks the words of a search.
@Composable
internal fun DecisionRow(d: LoggedDecision, now: Long, links: FindLinks, named: Boolean = true, marks: String = "") =
    ItemRow(
        bolded(d.text, marks),
        { links.decision(d) },
        RowLead.None,
        line = if (named) bolded(meetingTitle(d.meeting), marks) else null,
        time = d.meeting.startsAt?.let { shortDay(it, now) },
        lined = true
    )

// Only the newest month is open; a search shows all it found.
@Composable
internal fun AllDecisions(p: FindPage) {
    var query by rememberSaveable { mutableStateOf("") }
    var open by rememberSaveable(query) { mutableIntStateOf(1) }
    val log = remember(p.meetings, p.minute) { loggedDecisions(heldMeetings(p.meetings, p.now)) }
    val words = query.trim()
    val months = remember(log, words) { byMonth(findDecisions(log, words), p.now) { it.meeting.startsAt ?: 0L } }
    Column(Modifier.fillMaxSize()) {
        SearchField(query, { query = it }, "Find a decision, a meeting or a person", raised = true)
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
            val shown = if (words.isEmpty()) open else months.size
            monthRows(months, shown, { it.key }, { SectionHeader(it) }, { open++ }) { d ->
                DecisionRow(d, p.now, p.links, marks = words)
            }
            if (months.isEmpty()) {
                item(key = "none") { if (words.isEmpty()) NoDecisions() else NoDecision(words) { query = "" } }
            }
        }
    }
}

@Composable
private fun NoDecision(words: String, onClear: () -> Unit) =
    Column(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6)) {
        NothingSaid("No decision has ${if (' ' in words) "these words" else "this word"}.")
        Button("Clear", onClear, variant = ButtonVariant.Raised)
    }

// A decision that was changed later, over the one that took its place. key is its LoggedDecision.key.
@Composable
internal fun ChangedPage(meetings: List<Row>, key: String, now: Long, links: FindLinks) {
    val d = remember(meetings, key) { loggedDecisions(heldMeetings(meetings, now)).firstOrNull { it.key == key } }
        ?: return GonePage(links.pop)
    val day = d.meeting.startsAt?.let { longDay(it, now) }.orEmpty()
    TitledPage(d.text, "${meetingTitle(d.meeting)}, $day", links.pop) {
        d.newer?.let { n -> item(key = "newer") { DecidedAgain(n, now) { links.decided(n) } } }
    }
}

@Composable
private fun DecidedAgain(d: LoggedDecision, now: Long, onOpen: () -> Unit) =
    Box(Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4)) {
        Panel(Modifier.clip(RoundedCornerShape(Tokens.radiusLg)).clickable(onClick = onOpen)) {
            Column {
                val day = d.meeting.startsAt?.let { longDay(it, now) }.orEmpty()
                Text("Decided again on $day", style = Type.meta, color = palette.fgMuted)
                Text(d.text, style = Type.body, color = palette.fg)
            }
        }
    }
