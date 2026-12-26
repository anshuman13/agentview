package no.pradhan.agentview.nativeapp.app

import androidx.compose.foundation.layout.Column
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
import no.pradhan.agentview.nativeapp.codex.PageAsk
import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.TaskActions
import no.pradhan.agentview.nativeapp.codex.jobName
import no.pradhan.agentview.nativeapp.codex.jobs.JobPageView
import no.pradhan.agentview.nativeapp.codex.jobs.RoutineNav
import no.pradhan.agentview.nativeapp.codex.jobs.RoutinesPage
import no.pradhan.agentview.nativeapp.codex.meetings.ALL_MEETINGS
import no.pradhan.agentview.nativeapp.codex.meetings.FIND_ROUTES
import no.pradhan.agentview.nativeapp.codex.meetings.FindLinks
import no.pradhan.agentview.nativeapp.codex.meetings.FindPages
import no.pradhan.agentview.nativeapp.codex.meetings.GoneMeeting
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingCtx
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingMoves
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingPage
import no.pradhan.agentview.nativeapp.codex.meetings.MeetingRoutes
import no.pradhan.agentview.nativeapp.codex.meetings.PersonDoes
import no.pradhan.agentview.nativeapp.codex.meetings.PersonPage
import no.pradhan.agentview.nativeapp.codex.meetings.SeriesPage
import no.pradhan.agentview.nativeapp.codex.meetings.decidedOf
import no.pradhan.agentview.nativeapp.codex.meetings.findTitle
import no.pradhan.agentview.nativeapp.codex.overview.DAY_ROUTES
import no.pradhan.agentview.nativeapp.codex.overview.dayTitle
import no.pradhan.agentview.nativeapp.codex.overview.saidOf
import no.pradhan.agentview.nativeapp.codex.plan.NEXT_ROUTE
import no.pradhan.agentview.nativeapp.codex.plan.On
import no.pradhan.agentview.nativeapp.codex.plan.PLAN_ROUTE
import no.pradhan.agentview.nativeapp.codex.tasks.TASKS_ROUTE
import no.pradhan.agentview.nativeapp.codex.wiki.LibraryNav
import no.pradhan.agentview.nativeapp.codex.wiki.LibrarySheets
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewListPage
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewNav
import no.pradhan.agentview.nativeapp.codex.wiki.WikiIndexPage
import no.pradhan.agentview.nativeapp.codex.wiki.WikiPageView
import no.pradhan.agentview.nativeapp.codex.wiki.proposalProfile
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.PageHeader

// The pages the Mordin tab shows beyond Overview, Tasks and Board: Meetings, Wiki and Jobs with the pages under them.
// Meetings, Wiki and Jobs are tab roots, passed as the page value. A pushed route is "meeting:<key>" (ending in #notes
// to focus My notes, #said=<query> to open the transcript searched for it, or #decided=<n> to mark a decision),
// "person:<name>", "wiki:<key>" (ending in #<claim id> to open a claim), "job:<key>", "series:<key>", "review" or a
// page of meetings/FindPages.kt.

private fun keyOf(route: String) = route.substringAfter(':')

fun routeTitle(route: String, st: CodexState): String = when {
    route == "meetings" -> "Meetings"
    route.startsWith(FIND_ROUTES) -> findTitle(route)
    route.startsWith("meeting:") -> "Meeting"
    route == "review" -> "Review"
    route == "wiki" || route.startsWith("wiki:") -> "Library"
    route == "jobs" -> "Routines"
    route.startsWith(CARD_ROUTE) -> "Task"
    route.startsWith(PROJECT_ROUTE) -> "Project"
    route.startsWith(TASKS_ROUTE) -> "Tasks"
    route.startsWith("search") -> "Search"
    else -> dayOrJob(route, st)
}

private fun dayOrJob(route: String, st: CodexState) = when {
    route.startsWith(NEXT_ROUTE) -> On.Tomorrow.title
    route.startsWith(PLAN_ROUTE) -> On.Today.title
    route in DAY_ROUTES -> dayTitle(route)
    else -> jobTitle(route, st)
}

private fun jobTitle(route: String, st: CodexState) =
    st.jobs.firstOrNull { it.key == keyOf(route) && !it.deleted }?.let(::jobName) ?: "Job"

// "wiki:memory", ending in #<id> to open one: the Memory page under More, not a page of the Mordin tab.
internal const val MEMORY_ROUTE = "wiki:memory"

fun isMemoryRoute(route: String) = route.substringBefore('#') == MEMORY_ROUTE

fun claimRoute(f: Row): String = (
    f.str("page_id")?.ifEmpty {
        null
    }?.let { "wiki:${f.profile}:$it" } ?: MEMORY_ROUTE
    ) + "#${f.id}"

internal fun meetingRoutes(push: (String) -> Unit) = MeetingRoutes(
    { push("meeting:${it.key}") },
    { push("meeting:${it.key}#notes") },
    { push("person:$it") },
    { push(ALL_MEETINGS) }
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
    push: (String) -> Unit,
    pop: () -> Unit,
    onTask: (Row) -> Unit,
) {
    val key = keyOf(route)
    val wikiRoute = route.substringBefore('#')
    val anchor = route.substringAfter('#', "").ifEmpty { null }
    val openMeeting = { m: Row -> push("meeting:${m.key}") }
    val to = MeetingMoves(pop, openMeeting, { push("person:$it") }, { push("series:$it") }, onTask)
    val scope = rememberCoroutineScope()
    val openChat: (String) -> Unit = { id ->
        scope.launch {
            if (hub.openSaved(id)) hub.link.value = DeepLink(view = "agents")
        }
    }
    when {
        route.startsWith(FIND_ROUTES) -> FindPages(route, hub, st, profile, now, FindLinks(push, pop))
        route.startsWith("meeting:") -> {
            val m = st.meetings.firstOrNull { it.key == keyOf(wikiRoute) && !it.deleted }
            if (m == null) {
                GoneMeeting(pop)
            } else {
                val toNotes = { push(wikiRoute) }
                MeetingPage(
                    MeetingCtx(hub, st, m, now, actions, ops, to),
                    toNotes.takeIf { anchor == "notes" },
                    saidOf(route),
                    decidedOf(anchor)
                )
            }
        }
        route.startsWith("series:") ->
            SeriesPage(st, key, now, actions.takeUnless { hub.readOnly }, to, FindLinks(push, pop))
        route == "review" -> ReviewListPage(
            st,
            profile,
            now,
            actions,
            ops.review,
            hub.readOnly,
            ReviewNav(pop, { f -> push(claimRoute(f)) }, openChat)
        )
        route.startsWith("person:") -> PersonPage(
            hub,
            st,
            key,
            now,
            PersonDoes(actions, ops, { push(claimRoute(it)) }) { push("meeting:${it.key}#notes") },
            to
        )
        route == "wiki" -> LibraryPage(hub, st, profile, now, actions, push)
        route.startsWith("wiki:") -> {
            val p = st.pages.firstOrNull { it.key == keyOf(wikiRoute) && !it.deleted }
            if (p == null) {
                Column {
                    PageHeader("Library", pop)
                    EmptyState("This page is gone", small = false)
                }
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
                EmptyState("This routine is gone", small = false)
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
fun LibraryMenu(hub: Hub, push: (String) -> Unit, close: () -> Unit) {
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
