package no.pradhan.agentview.nativeapp.codex.meetings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonRow
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.PageTitle
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.liveRows
import no.pradhan.agentview.nativeapp.codex.neverSynced
import no.pradhan.agentview.nativeapp.codex.tasks.matchesProfile

// The pages that find what was said and decided, and their routes. All meetings and All decisions have their name in
// the header; the others, whose route starts with MEETING_PAGES, only a way back, with the title on the page.

const val FIND_ROUTES = "meetings:"
const val ALL_MEETINGS = FIND_ROUTES + "all"
const val ALL_DECISIONS = FIND_ROUTES + "decided"
const val MEETING_PAGES = FIND_ROUTES + "page:"
const val DECISIONS_ROUTE = MEETING_PAGES + "decisions"
private const val SAID_ROUTE = MEETING_PAGES + "said:"
private const val CHANGED_ROUTE = MEETING_PAGES + "changed:"
private const val SERIES_ROUTE = MEETING_PAGES + "series:"

fun findTitle(route: String) = when {
    route == ALL_MEETINGS -> "All meetings"
    route == ALL_DECISIONS -> "All decisions"
    route == DECISIONS_ROUTE -> "Decisions"
    route.startsWith(SERIES_ROUTE) -> "Its meetings"
    else -> "Meeting"
}

// Where these pages lead.
internal class FindLinks(val push: (String) -> Unit, val pop: () -> Unit) {
    fun meeting(m: Row) = push("meeting:${m.key}")

    fun notes(m: Row) = push("meeting:${m.key}#notes")

    fun said(m: Row) = push(SAID_ROUTE + m.key)

    fun ofSeries(key: String) = push(SERIES_ROUTE + key)

    fun changed(d: LoggedDecision) = push(CHANGED_ROUTE + d.key)

    // A decision that was changed later opens what became of it, another its meeting.
    fun decision(d: LoggedDecision) = if (d.newer == null) decided(d) else changed(d)

    fun decided(d: LoggedDecision) = push(decidedRoute(d.meeting.key, d.at))
}

private const val DECIDED = "decided="

private fun decidedRoute(key: String, at: Int) = "meeting:$key#$DECIDED$at"

// Which decision a meeting was opened at.
internal fun decidedOf(anchor: String?): Int? =
    anchor?.takeIf { it.startsWith(DECIDED) }?.removePrefix(DECIDED)?.toIntOrNull()

@Composable
internal fun FindPages(route: String, hub: Hub, st: CodexState, profile: String?, now: Long, links: FindLinks) {
    if (noMeetings(st)) {
        val scope = rememberCoroutineScope()
        return Column(Modifier.fillMaxSize()) {
            if (route.startsWith(MEETING_PAGES)) PageHeader("", onBack = links.pop)
            NotLoaded { scope.launch { hub.codex.sync() } }
        }
    }
    val mine = remember(st.meetings, profile) { st.meetings.filter { matchesProfile(profile, it) } }
    val page = FindPage(hub, mine, st.items, profile, now, links)
    when {
        route == ALL_MEETINGS -> AllMeetings(page)
        route == ALL_DECISIONS -> AllDecisions(page)
        route == DECISIONS_ROUTE -> LatestDecisions(page)
        route.startsWith(SAID_ROUTE) ->
            SaidPage(hub, st.meetings.live(route.removePrefix(SAID_ROUTE)), now, links)
        route.startsWith(CHANGED_ROUTE) -> ChangedPage(st.meetings, route.removePrefix(CHANGED_ROUTE), now, links)
        else -> OccurrencesPage(st.meetings, route.removePrefix(SERIES_ROUTE), now, links)
    }
}

// The meetings have never been read, so nothing can be said about them.
internal fun noMeetings(st: CodexState) = neverSynced(st) && liveRows(st.meetings).isEmpty()

private fun List<Row>.live(key: String) = firstOrNull { it.key == key && !it.deleted }

// What the pages of all meetings share. meetings are those of the shown profile.
internal class FindPage(
    val hub: Hub,
    val meetings: List<Row>,
    val items: List<Row>,
    val profile: String?,
    val now: Long,
    val links: FindLinks
) {
    val minute get() = now / MINUTE_MS
}

// A page with a way back and its title over what it shows, and one button at the bottom.
@Composable
internal fun TitledPage(
    title: String,
    under: String,
    onBack: () -> Unit,
    foot: Pair<String, () -> Unit>? = null,
    content: LazyListScope.() -> Unit
) = Column(Modifier.fillMaxSize()) {
    PageHeader("", onBack = onBack)
    LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(bottom = Tokens.sp16)) {
        item(key = "title") {
            Column(Modifier.padding(bottom = Tokens.sp4)) {
                PageTitle(title)
                if (under.isNotEmpty()) HeadLine(under)
            }
        }
        content()
    }
    foot?.let { (label, onClick) -> PageFoot(label, onClick) }
}

@Composable
internal fun PageFoot(label: String, onClick: () -> Unit) = ButtonRow(Modifier.padding(vertical = Tokens.sp6)) {
    Button(label, onClick, Modifier.weight(1f))
}

@Composable
internal fun GonePage(onBack: () -> Unit) = TitledPage("Meeting", "This meeting is gone", onBack) {}

// The rows of the months that are open, each month under its name, then the line that opens one more.
internal fun <T> LazyListScope.monthRows(
    months: List<MonthRows<T>>,
    open: Int,
    key: (T) -> String,
    heading: @Composable (String) -> Unit,
    onMore: () -> Unit,
    row: @Composable (T) -> Unit
) {
    months.take(open).forEach { m ->
        item(key = "month-${m.label}") { heading(m.label) }
        items(m.rows, key = { "row-${key(it)}" }) { row(it) }
    }
    olderLabel(months, open)?.let { item(key = "older") { MoreRow(it, onMore, icon = "chevron-right") } }
}

// What a page says when it has nothing for the words, with the ways on.
@Composable
internal fun ColumnScope.NothingSaid(text: String) =
    Text(text, Modifier.padding(bottom = Tokens.sp8), style = Type.body, color = palette.fg)
