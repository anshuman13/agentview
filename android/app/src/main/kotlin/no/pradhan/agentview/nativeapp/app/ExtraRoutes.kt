package no.pradhan.agentview.nativeapp.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.app.hub.review
import no.pradhan.agentview.nativeapp.codex.CodexOps
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.PERSONAL
import no.pradhan.agentview.nativeapp.codex.PageAsk
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.WORK
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.codex.jobs.JobPageView
import no.pradhan.agentview.nativeapp.codex.jobs.RoutineNav
import no.pradhan.agentview.nativeapp.codex.jobs.RoutinesPage
import no.pradhan.agentview.nativeapp.codex.meetings.GoneMeeting
import no.pradhan.agentview.nativeapp.codex.meetings.MEETING_SEARCH
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingCtx
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingMoves
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPage
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingRoutes
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingSearchPage
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingsListPage
import no.pradhan.agentview.nativeapp.codex.meetings.PersonPage
import no.pradhan.agentview.nativeapp.codex.meetings.SeriesPage
import no.pradhan.agentview.nativeapp.codex.meetings.newNotes
import no.pradhan.agentview.nativeapp.codex.overview.saidOf
import no.pradhan.agentview.nativeapp.codex.overview.saidRoute
import no.pradhan.agentview.nativeapp.codex.wiki.LibraryNav
import no.pradhan.agentview.nativeapp.codex.wiki.LibrarySheets
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewListPage
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewNav
import no.pradhan.agentview.nativeapp.codex.wiki.WikiIndexPage
import no.pradhan.agentview.nativeapp.codex.wiki.WikiPageView
import no.pradhan.agentview.nativeapp.codex.wiki.proposalProfile
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.MenuItem

// The pages the Codex tab shows beyond Overview, Tasks and Board: Meetings, Wiki and Jobs with the pages under them.
// Meetings, Wiki and Jobs are tab roots, passed as the page value. A pushed route is "meeting:<key>" (ending in #notes
// to focus My notes, or #said=<query> to open the transcript searched for it), "person:<name>", "wiki:<key>" (ending in
// #<claim id> to open a claim), "job:<key>", "series:<key>" or "review".
val EXTRA_ROOTS = setOf("meetings", "jobs", "wiki")
const val ROUTE_SEP = '\u0001'

fun routesOf(text: String): List<String> = if (text.isEmpty()) emptyList() else text.split(ROUTE_SEP)
fun pushRoute(text: String, route: String) = if (text.isEmpty()) route else text + ROUTE_SEP + route
fun popRoute(text: String) = text.substringBeforeLast(ROUTE_SEP, "")

private fun keyOf(route: String) = route.substringAfter(':')

fun routeTitle(route: String, st: CodexState): String = when {
    route == "meetings" -> "Meetings"
    route == MEETING_SEARCH -> "Search"
    route.startsWith("meeting:") -> "Meeting"
    route.startsWith("person:") -> "Person"
    route.startsWith("series:") -> "Series"
    route == "review" -> "Review"
    route == "wiki" || route.startsWith("wiki:") -> "Library"
    route == "jobs" -> "Routines"
    route == "search" -> "Search"
    else -> jobTitle(route, st)
}

private fun jobTitle(route: String, st: CodexState) =
    st.jobs.firstOrNull { it.key == keyOf(route) && !it.deleted }?.let(::jobName) ?: "Job"

// "wiki:memory", ending in #<id> to open one: the Memory page under More, not a page of the Codex tab.
private const val MEMORY_ROUTE = "wiki:memory"

fun isMemoryRoute(route: String) = route.substringBefore('#') == MEMORY_ROUTE

fun claimRoute(f: Row): String = (
    f.str("page_id")?.ifEmpty {
        null
    }?.let { "wiki:${f.profile}:$it" } ?: MEMORY_ROUTE
    ) + "#${f.id}"

private fun meetingRoutes(push: (String) -> Unit) = MeetingRoutes(
    { push("meeting:${it.key}") },
    { push("meeting:${it.key}#notes") },
    { m, words -> push(saidRoute(m.key, words)) },
    { push("person:$it") }
)

@Composable
fun ExtraContent(
    route: String,
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    ops: CodexOps,
    chips: Set<String>,
    onChip: (String) -> Unit,
    push: (String) -> Unit,
    pop: () -> Unit,
    onTask: (Row) -> Unit,
) {
    val key = keyOf(route)
    val wikiRoute = route.substringBefore('#')
    val anchor = route.substringAfter('#', "").ifEmpty { null }
    val openMeeting = { m: Row -> push("meeting:${m.key}") }
    val scope = rememberCoroutineScope()
    val openChat: (String) -> Unit = { id ->
        scope.launch {
            if (hub.openSaved(id)) hub.link.value = DeepLink(view = "agents")
        }
    }
    when {
        route == "meetings" -> MeetingsListPage(hub, st, profile, now, meetingRoutes(push))
        route == MEETING_SEARCH ->
            MeetingSearchPage(hub, st, profile, now, chips, onChip, meetingRoutes(push))
        route.startsWith("meeting:") -> {
            val m = st.meetings.firstOrNull { it.key == keyOf(wikiRoute) && !it.deleted }
            if (m == null) {
                GoneMeeting(pop)
            } else {
                val to = MeetingMoves(pop, openMeeting, { push("person:$it") }, { push("series:$it") }, onTask)
                val toNotes = {
                    pop()
                    push(wikiRoute)
                }
                MeetingPage(
                    MeetingCtx(hub, st, m, now, actions, ops, to),
                    toNotes.takeIf { anchor == "notes" },
                    saidOf(route)
                )
            }
        }
        route.startsWith("series:") -> SeriesPage(hub, st, key, now, actions, openMeeting)
        route == "review" -> ReviewListPage(
            st,
            profile,
            now,
            actions,
            ops.review,
            hub.readOnly,
            ReviewNav(pop, { f -> push(claimRoute(f)) }, openChat)
        )
        route.startsWith(
            "person:"
        ) -> PersonPage(hub, st, key, now, actions, ops, openMeeting, { f -> push(claimRoute(f)) }, onTask) {
            push("meeting:${it.key}#notes")
        }
        route == "wiki" -> LibraryPage(hub, st, profile, now, actions, push)
        route.startsWith("wiki:") -> {
            val p = st.pages.firstOrNull { it.key == keyOf(wikiRoute) && !it.deleted }
            if (p == null) {
                EmptyState("This page is gone", icon = "book", small = false, action = {
                    Button("Back", pop, size = ButtonSize.Sm)
                })
            } else {
                WikiPageView(
                    st, p, profile, now, actions, ops.review, { push("review") }, pop, openChat, anchor,
                    onAsk = if (hub.readOnly) {
                        null
                    } else {
                        (
                            { text ->
                                hub.askCodex(
                                    text,
                                    p.profile
                                )
                            }
                            )
                    },
                    readOnly = hub.readOnly, onTask = onTask, onMeeting = openMeeting
                )
            }
        }
        route == "jobs" -> RoutinesPage(
            hub,
            st,
            profile,
            now,
            actions,
            RoutineNav(onTask, { push("job:${it.key}") }, openChat)
        )
        else -> {
            val j = st.jobs.firstOrNull { it.key == key && !it.deleted }
            if (j == null) {
                EmptyState("This routine is gone", icon = "history", small = false, action = {
                    Button("Back", pop, size = ButtonSize.Sm)
                })
            } else {
                JobPageView(hub, st, j, now, actions, onTask)
            }
        }
    }
}

@Composable
private fun LibraryPage(
    hub: Hub,
    st: CodexState,
    profile: String?,
    now: Long,
    actions: TaskActions,
    push: (String) -> Unit
) {
    val asked by hub.shell.pageAsk.collectAsStateWithLifecycle()
    WikiIndexPage(
        st,
        profile,
        now,
        actions,
        hub.readOnly,
        LibraryNav(
            { push("wiki:${it.key}") },
            { push(claimRoute(it)) },
            { push("review") },
            if (hub.readOnly) null else ({ text -> hub.askCodex(text, proposalProfile(null, profile)) })
        ),
        LibrarySheets(asked) { hub.shell.pageAsk.value = it }
    )
}

@Composable
fun ExtraMenu(
    route: String,
    hub: Hub,
    profile: String?,
    now: Long,
    push: (String) -> Unit,
    close: () -> Unit
) {
    if (route == "wiki") LibraryMenu(hub, push, close)
    if (route != "meetings") return
    MenuItem("Take notes", "edit", {
        close()
        val row = newNotes(if (profile == PERSONAL) PERSONAL else WORK, now)
        if (hub.codex.add(row)) push("meeting:${row.key}")
    })
}

@Composable
private fun LibraryMenu(hub: Hub, push: (String) -> Unit, close: () -> Unit) {
    val ask = { sheet: PageAsk ->
        {
            close()
            hub.shell.pageAsk.value = sheet
        }
    }
    MenuItem("Notes", "note", ask(PageAsk.Notes))
    if (!hub.readOnly) MenuItem("Ask", "sparkle", ask(PageAsk.AskLibrary))
    MenuItem("Review claims", "checklist", {
        close()
        push("review")
    })
}
